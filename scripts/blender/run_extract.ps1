<#
  Full V3 4-chunk South Campus extraction, low-poly colliders, tree prototypes,
  600-900 tree sampling, 1:1 orthographic minimap, and manifest generation.
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/blender/run_extract.ps1
#>
[CmdletBinding()]
param(
    [string[]] $Slice = @(
        'core_plaza','yuelu_academy','peach_lake_east','south_engineering',
        'tree_camphor','tree_courtyard','tree_ginkgo','tree_willow',
        'trees_sample',
        'prop_bike','prop_bench','prop_stall','prop_planter'
    ),
    [string] $Blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe',
    [switch] $SkipMinimap,
    [switch] $SkipManifest
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$cache = Join-Path $PSScriptRoot 'cache'
$assets = Join-Path $repo 'public/assets'
$extractor = Join-Path $PSScriptRoot 'extract_digitalhnu.py'
$minimapScript = Join-Path $PSScriptRoot 'render_minimap.py'
New-Item -ItemType Directory -Force -Path $cache, "$assets/campus", "$assets/props" | Out-Null
$cli = (Get-Command gltf-transform.cmd -ErrorAction Stop).Source

function Invoke-Blender([string] $label, [string[]] $cmdArgs, [string] $log, [string] $errors) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    Write-Output "Running Blender: $label"
    $process = Start-Process -FilePath $Blender -ArgumentList $cmdArgs -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $log -RedirectStandardError $errors
    $null = $process.Handle
    $peak = 0L
    while (-not $process.WaitForExit(150)) {
        $process.Refresh()
        $peak = [Math]::Max($peak, $process.PeakWorkingSet64)
        if ($peak -gt 3800MB) {
            $process.Kill()
            throw "Stopped $label before reaching the 4 GiB working set limit. See $log"
        }
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Encoding UTF8 -Tail 30 }
        if (Test-Path -LiteralPath $errors) { Get-Content -LiteralPath $errors -Encoding UTF8 -Tail 30 }
        throw "Blender failed for $label (exit $($process.ExitCode))"
    }
    return @{ peak = $peak; seconds = [math]::Round($timer.Elapsed.TotalSeconds, 2) }
}

function Optimize-Glb([string] $raw, [string] $out, [string] $label, [int] $limit, [bool] $withTextures) {
    $options = @('--compress','meshopt','--join','false','--palette','false','--simplify','false')
    $codec = 'none'
    if ($withTextures) {
        $codec = 'webp'
        & $cli optimize $raw $out @options --texture-compress webp --texture-size 1024
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Retrying $label without WebP re-encoding."
            $codec = 'original'
            & $cli optimize $raw $out @options
            if ($LASTEXITCODE -ne 0) { throw "Meshopt failed for $label" }
        }
    } else {
        & $cli optimize $raw $out @options
        if ($LASTEXITCODE -ne 0) { throw "Meshopt failed for $label" }
    }
    $size = (Get-Item -LiteralPath $out).Length
    $validation = & $cli validate $out --format csv
    if ($LASTEXITCODE -ne 0) { throw "glTF validation failed for $label" }
    $problems = @($validation | ConvertFrom-Csv | Where-Object {
        $_.severity -eq '0' -or $_.severity -eq '1'
    })
    if ($problems.Count -gt 0) {
        Write-Output $problems
        throw "glTF validator reported errors or warnings for $label"
    }
    if ($size -gt $limit) { throw "$label is over budget at $size bytes (limit $limit)" }
    return @{ bytes = $size; codec = $codec }
}

function Export-CampusSlice([string] $key) {
    $log = Join-Path $cache "$key.log"
    $errors = Join-Path $cache "$key.errors.log"
    if ($key -eq 'trees_sample') {
        $outJson = Join-Path $cache 'trees_raw.json'
        $cmdArgs = @('-b','--factory-startup','-noaudio','--python-exit-code','1','-P',('"{0}"' -f $extractor),
                     '--',$key,('"{0}"' -f $outJson))
        $res = Invoke-Blender $key $cmdArgs $log $errors
        Write-Output "Sampled campus trees in $($res.seconds)s (peak $([math]::Round($res.peak/1MB)) MB)"
        return
    }

    $isProp = $key.StartsWith('prop_')
    $isTree = $key.StartsWith('tree_')
    $isChunk = (-not $isProp) -and (-not $isTree)
    $raw = Join-Path $cache "$key.glb"
    $out = Join-Path $cache "$key.web.glb"
    $cmdArgs = @('-b','--factory-startup','-noaudio','--python-exit-code','1','-P',('"{0}"' -f $extractor),
                 '--',$key,('"{0}"' -f $raw))
    $res = Invoke-Blender $key $cmdArgs $log $errors
    if (-not (Test-Path -LiteralPath $raw)) { throw "Missing output $raw" }

    $limit = if ($isTree) { 200000 } elseif ($isProp) { 500000 } elseif ($key -eq 'south_engineering') { 4600000 } else { 5100000 }
    $opt = Optimize-Glb $raw $out $key $limit (-not $isTree)
    $destRel = if ($isProp -or $isTree) { "props/$key.glb" } else { "campus/chunk_$key.glb" }
    Copy-Item -LiteralPath $out -Destination (Join-Path $assets $destRel) -Force
    Remove-Item -LiteralPath $out -Force

    $colBytes = 0
    if ($isChunk) {
        $rawCol = Join-Path $cache "${key}_collider.glb"
        $outCol = Join-Path $cache "${key}_collider.web.glb"
        if (-not (Test-Path -LiteralPath $rawCol)) { throw "Missing collider output $rawCol" }
        $optCol = Optimize-Glb $rawCol $outCol "${key}_collider" 1500000 $false
        $colBytes = $optCol.bytes
        Copy-Item -LiteralPath $outCol -Destination (Join-Path $assets "campus/chunk_${key}_collider.glb") -Force
        Remove-Item -LiteralPath $rawCol,$outCol -Force
    } else {
        Remove-Item -LiteralPath $raw -Force
    }

    $stats = [ordered]@{
        slice=$key; bytes=$opt.bytes; colliderBytes=$colBytes; codec=$opt.codec;
        peakMB=[math]::Round($res.peak / 1MB, 1); blenderSeconds=$res.seconds
    }
    $stats | ConvertTo-Json | Set-Content -Encoding Ascii -LiteralPath "$cache/$key.stats.json"
    Write-Output ($stats | ConvertTo-Json -Compress)
}

foreach ($key in $Slice) { Export-CampusSlice $key }

if (-not $SkipMinimap) {
    $png = Join-Path $cache 'minimap.png'
    $webp = Join-Path $assets 'campus/minimap.webp'
    $treesJson = Join-Path $cache 'trees_raw.json'
    $cmdArgs = @('-b','--factory-startup','-noaudio','--python-exit-code','1','-P',('"{0}"' -f $minimapScript),
                 '--','--input-dir',('"{0}"' -f $cache),'--trees-json',('"{0}"' -f $treesJson),'--output-png',('"{0}"' -f $png))
    $res = Invoke-Blender 'minimap' $cmdArgs (Join-Path $cache 'minimap.log') (Join-Path $cache 'minimap.errors.log')
    & python -c "
from PIL import Image
img = Image.open(r'$png')
for q in (84, 78, 72, 66, 60):
    img.save(r'$webp', 'WEBP', quality=q, method=6)
    import os
    sz = os.path.getsize(r'$webp')
    print(f'minimap.webp q={q}: {sz} bytes')
    if sz <= 250000:
        break
assert sz <= 250000, f'minimap.webp too large: {sz}'
"
    if ($LASTEXITCODE -ne 0) { throw 'Minimap WebP conversion failed.' }
}

# Remove large raw visual chunk GLBs after minimap render
foreach ($cid in @('core_plaza','yuelu_academy','peach_lake_east','south_engineering')) {
    $raw = Join-Path $cache "$cid.glb"
    if (Test-Path -LiteralPath $raw) { Remove-Item -LiteralPath $raw -Force }
}

if (-not $SkipManifest) {
    & node (Join-Path $PSScriptRoot 'manifest.mjs') --write
    if ($LASTEXITCODE -ne 0) { throw 'Manifest verification failed.' }
}
