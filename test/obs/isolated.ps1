# Run the local-only app against a disposable media-only OBS instance.
param([switch]$CheckOnly,[switch]$VideoSettings)
$ErrorActionPreference='Stop'
$original=$env:IIDX_OBS_CASE
$case='portable-'+[guid]::NewGuid().ToString('N').Substring(0,10)
$env:IIDX_OBS_CASE=$case
$room=Join-Path $PSScriptRoot "cases\$case"
$exe=Join-Path $room 'studio\bin\64bit\obs64.exe'
$driver=Join-Path $PSScriptRoot 'isolated.cjs'
$started=$false
try{
 & (Join-Path $PSScriptRoot 'setup.ps1') -CheckOnly
 if(Get-Process -Name IIDXReplay,obs64 -ErrorAction SilentlyContinue){throw 'Existing OBS or game marker present. No action taken.'}
 node $driver prepare
 if($LASTEXITCODE -ne 0){throw 'Could not prepare media-only test'}
 if(Get-NetTCPConnection -State Listen -LocalPort 44656 -ErrorAction SilentlyContinue){throw 'Isolated WebSocket port busy'}
 & (Join-Path $room 'launch.ps1')
 $labId=[int](Get-Content -LiteralPath (Join-Path $room 'lab.pid'))
 $started=$true
 $ready=$false
 for($n=0;$n -lt 35;$n++){
  Start-Sleep -Milliseconds 650
  $lab=Get-Process -Id $labId -ErrorAction Stop
  if($lab.Path -ne $exe){throw 'Process does not match portable OBS'}
  $listeners=@(Get-NetTCPConnection -State Listen -LocalPort 44656 -ErrorAction SilentlyContinue)
  if(!$listeners){continue}
  if(@($listeners|Where-Object OwningProcess -ne $labId).Count){throw 'Test port belongs to another process'}
  $ready=$true
  break
 }
 if(!$ready){throw 'Portable WebSocket did not start'}
 Start-Sleep -Seconds 2
 node $driver verify
 if($LASTEXITCODE -ne 0){throw 'Portable profile was not confirmed'}
 if($VideoSettings){
  node (Join-Path $PSScriptRoot 'video34.cjs')
  if($LASTEXITCODE -ne 0){throw 'OBS video settings regression failed'}
 }elseif(!$CheckOnly){
  node (Join-Path $PSScriptRoot 'run.cjs') 'fixture-spl.mp4' --restart --isolated
  if($LASTEXITCODE -ne 0){throw 'Local-only recording regression failed'}
 }
}finally{
 try{
  if($started -and (Get-Process -Id $labId -ErrorAction SilentlyContinue)){
   & (Join-Path $room 'stop.ps1')
   node $driver closed
   if($LASTEXITCODE -ne 0){throw 'Portable profile shutdown not verified'}
  }
 }finally{$env:IIDX_OBS_CASE=$original}
}
