# Rebuild the isolated test runtime on this PC, or reuse a closed IIDXLab.
param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$source = 'D:\Steam\steamapps\common\OBS Studio'
$runtime = Join-Path $PSScriptRoot 'studio'
$work = (Resolve-Path "$PSScriptRoot\..\..").Path
if (Get-NetTCPConnection -State Listen -LocalPort 44656 -ErrorAction SilentlyContinue) { throw 'Test port in use.' }
if (Test-Path -LiteralPath $runtime) {
  $exe=Join-Path $runtime 'bin\64bit\obs64.exe'
  if ((Get-Item -LiteralPath $runtime).LinkType -or (Get-ChildItem -LiteralPath $runtime -Recurse -Force -Attributes ReparsePoint)) {throw 'Unexpected link inside the test runtime'}
  if (Get-Process -Name obs64 -ErrorAction SilentlyContinue | Where-Object Path -eq $exe) {throw 'Lab OBS is in use'}
  $homeDir=Join-Path $runtime 'config\obs-studio'
  $profile=Get-Content -LiteralPath (Join-Path $homeDir 'basic\profiles\IIDXLab\basic.ini')
  $settings=Get-Content -LiteralPath (Join-Path $homeDir 'plugin_config\obs-websocket\config.json') -Raw | ConvertFrom-Json
  $capture=(Join-Path $PSScriptRoot 'capture').Replace('\','/')
  if($profile -notcontains 'Name=IIDXLab' -or $profile -notcontains "RecFilePath=$capture" -or $settings.server_port -ne 44656 -or $settings.server_enabled -or $settings.server_password){
    throw 'Existing directory is not a closed, isolated IIDXLab. No changes were made.'
  }
  Write-Output 'Closed IIDXLab verified; its OBS binaries can be reused'
} elseif (!$CheckOnly) {
  New-Item -ItemType Directory -Path $runtime | Out-Null
  foreach ($folder in 'bin','data','core') {
    Copy-Item -LiteralPath (Join-Path $source $folder) -Destination $runtime -Recurse
  }
}
if($CheckOnly){return}
New-Item -ItemType Directory -Path (Join-Path $runtime 'obs-plugins\64bit'),(Join-Path $PSScriptRoot 'capture') -Force | Out-Null
Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination (Join-Path $PSScriptRoot 'IIDXReplay.exe')
if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'areas.json'))){
  Copy-Item -LiteralPath (Join-Path $work 'areas.json') -Destination (Join-Path $PSScriptRoot 'areas.json')
}
foreach ($sample in @(@('fixture.mp4',740,147),@('fixture-spl.mp4',1404,150),@('fixture-partial.mp4',835,214))) {
  $dest=Join-Path $PSScriptRoot $sample[0]
  if (!(Test-Path -LiteralPath $dest)) {
    $sourceMovie=node (Join-Path $work 'test\media-source.cjs')
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $sourceMovie -PathType Leaf)) {throw 'Missing original IIDX capture'}
    & (Join-Path $work 'ffmpeg.exe') -nostdin -v error -n -ss $sample[1] -i $sourceMovie -t $sample[2] -map 0:v:0 -map 0:a:0 -c copy -movflags +faststart $dest
    if ($LASTEXITCODE -ne 0) {throw 'Could not prepare sample'}
  }
}
node (Join-Path $PSScriptRoot 'prepare.cjs')
if ($LASTEXITCODE -ne 0) {throw 'Could not prepare profile'}
& (Join-Path $PSScriptRoot 'launch.ps1')
