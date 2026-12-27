<#
  Wave 6.1A high-fidelity staged extraction and Meshopt packaging.
  Source archives remain read-only. All intermediate files live under cache.
#>
[CmdletBinding()]
param([string] $Blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe',
      [switch] $SkipManifest)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$cache = Join-Path $PSScriptRoot 'cache'
New-Item -ItemType Directory -Force $cache, (Join-Path $root 'public/assets/campus') | Out-Null
function Invoke-Python([string] $script) {
  & python (Join-Path $PSScriptRoot $script)
  if ($LASTEXITCODE) { throw "$script failed with exit $LASTEXITCODE" }
}
function Invoke-BlenderStage {
  $args = @('-b','--factory-startup','--disable-autoexec','-noaudio',
            '--python-exit-code','1','-P',(Join-Path $PSScriptRoot 'extract_digitalhnu.py'),
            '--','campus',(Join-Path $cache 'raw'))
  & $Blender @args
  if ($LASTEXITCODE) { throw "Blender extraction failed with exit $LASTEXITCODE" }
}
Invoke-BlenderStage
Invoke-Python 'campus_ground.py'
Invoke-Python 'walls.py'
Invoke-Python 'campus_visual.py'
Invoke-Python 'streams.py'
& node (Join-Path $PSScriptRoot 'pack.mjs')
if ($LASTEXITCODE) { throw 'Meshopt packaging failed' }
& node (Join-Path $PSScriptRoot 'streets.mjs')
if ($LASTEXITCODE) { throw 'Street surface packaging failed' }
& node (Join-Path $PSScriptRoot 'forecourts.mjs')
if ($LASTEXITCODE) { throw 'Forecourt stitching failed' }
if (-not $SkipManifest) {
  & node (Join-Path $PSScriptRoot 'manifest.mjs') --write
  if ($LASTEXITCODE) { throw 'Manifest verification failed' }
}
Write-Output 'Wave 6.1A extraction, collider stitching and package validation complete.'
