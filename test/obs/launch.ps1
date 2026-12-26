$ErrorActionPreference="Stop"
$bin=(Resolve-Path (Join-Path $PSScriptRoot 'studio\bin\64bit')).Path
$exe=Join-Path $bin 'obs64.exe'
if (Get-Process -Name obs64 -ErrorAction SilentlyContinue | Where-Object Path -eq $exe) {throw 'Lab OBS already running'}
$p=Start-Process -FilePath $exe -WorkingDirectory $bin -ArgumentList '--portable','--multi','--disable-updater','--disable-missing-files-check','--disable-shutdown-check','--minimize-to-tray' -WindowStyle Hidden -PassThru
$p.Id | Set-Content (Join-Path $PSScriptRoot 'lab.pid')
$p | Select-Object Id,Path,SessionId