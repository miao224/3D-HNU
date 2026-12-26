<#
  From repository root, after npm ci, with Blender 5.3 and gltf-transform 4.5 installed:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/blender/run_extract.ps1
  To rebuild a single slice:
    .\scripts\blender\run_extract.ps1 -Slice yuelu_gate
  The Python reader has the local Unicode source path. DIGITALHNU_SOURCE overrides it.
  Only the cache and optimized web assets are written. No .blend files are needed.
#>
[CmdletBinding()]
param(
    [ValidateSet('dongfanghong','yuelu_gate','south_landmarks','prop_bike','prop_bench','prop_stall','prop_planter')]
    [string[]] $Slice = @('dongfanghong','yuelu_gate','south_landmarks','prop_bike','prop_bench','prop_stall','prop_planter'),
    [string] $Blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe',
    [switch] $SkipManifest
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$cache = Join-Path $PSScriptRoot 'cache'
$assets = Join-Path $repo 'public/assets'
$extractor = Join-Path $PSScriptRoot 'extract_digitalhnu.py'
New-Item -ItemType Directory -Force -Path $cache, "$assets/campus", "$assets/props" | Out-Null
$cli = (Get-Command gltf-transform.cmd -ErrorAction Stop).Source

function Export-CampusSlice([string] $key) {
    $isProp = $key.StartsWith('prop_')
    $file = if ($isProp) { "props/$key.glb" } else { "campus/chunk_$key.glb" }
    $raw = Join-Path $cache "$key.glb"
    $out = Join-Path $cache "$key.web.glb"
    $log = Join-Path $cache "$key.log"
    $errors = Join-Path $cache "$key.errors.log"
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $cmdArgs = @('-b','--factory-startup','-noaudio','--python-exit-code','1','-P',('"{0}"' -f $extractor),
                 '--',$key,('"{0}"' -f $raw))
    Write-Output "Extracting $key"
    $process = Start-Process -FilePath $Blender -ArgumentList $cmdArgs -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $log -RedirectStandardError $errors
    # Keep an open handle for ExitCode in Windows PowerShell 5.1.
    $null = $process.Handle
    $peak = 0L
    while (-not $process.WaitForExit(100)) {
        $process.Refresh()
        $peak = [Math]::Max($peak, $process.PeakWorkingSet64)
        if ($peak -gt 3800MB) {
            $process.Kill()
            throw "Stopped $key before reaching the 4 GiB working set limit. See $log"
        }
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $raw)) {
        Get-Content -LiteralPath $log,$errors -Encoding UTF8 -Tail 25
        throw "Blender failed for $key"
    }
    $seconds = $timer.Elapsed.TotalSeconds
    # Spatial batches and pre-simplified architecture are intentional. Joining
    # kilometre-wide objects before quantization would deform the local paving.
    $options = @('--compress','meshopt','--join','false','--palette','false','--simplify','false')
    $codec = 'webp'
    & $cli optimize $raw $out @options --texture-compress webp --texture-size 1024
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Retrying $key with the original image codec."
        $codec = 'original'
        & $cli optimize $raw $out @options
        if ($LASTEXITCODE -ne 0) { throw "Meshopt failed for $key" }
    }
    $limit = if ($isProp) { 500000 } elseif ($key -eq 'south_landmarks') { 8000000 } else { 6000000 }
    $size = (Get-Item -LiteralPath $out).Length
    $validation = & $cli validate $out --format csv
    if ($LASTEXITCODE -ne 0) { throw "glTF validation failed for $key" }
    $problems = @($validation | ConvertFrom-Csv | Where-Object {
        $_.severity -eq '0' -or $_.severity -eq '1'
    })
    if ($problems.Count -gt 0) {
        Write-Output $problems
        throw "glTF validator reported errors or warnings for $key"
    }
    $stats = [ordered]@{ slice=$key; bytes=$size; codec=$codec; peakWorkingSetBytes=$peak; blenderSeconds=[math]::Round($seconds,2)
                        totalSeconds=[math]::Round($timer.Elapsed.TotalSeconds,2) }
    $stats | ConvertTo-Json | Set-Content -Encoding Ascii -LiteralPath "$cache/$key.stats.json"
    Write-Output ($stats | ConvertTo-Json -Compress)
    if ($size -gt $limit) { throw "$key is over budget at $size bytes" }
    Copy-Item -LiteralPath $out -Destination (Join-Path $assets $file) -Force
    Remove-Item -LiteralPath $raw,$out -Force
}

foreach ($key in $Slice) { Export-CampusSlice $key }
if (-not $SkipManifest) {
    & node (Join-Path $PSScriptRoot 'manifest.mjs') --write
    if ($LASTEXITCODE -ne 0) { throw 'Manifest verification failed.' }
}
