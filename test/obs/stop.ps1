# Only close the portable OBS that launch.ps1 started, when all outputs are idle.
$ErrorActionPreference = 'Stop'
$expected = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'studio\bin\64bit\obs64.exe')).Path
$labId = [int](Get-Content -LiteralPath (Join-Path $PSScriptRoot 'lab.pid') -Raw)
$lab = Get-Process -Id $labId
if ($lab.Path -ne $expected) {throw 'PID does not match the isolated OBS'}
Push-Location -LiteralPath $PSScriptRoot
try {
  node -e @'
const {connect}=require('./lab.cjs');
(async()=>{
 const ws=await connect();
 try{
  for(const name of ['GetRecordStatus','GetStreamStatus','GetReplayBufferStatus','GetVirtualCamStatus']){
   if((await ws.call(name)).outputActive)throw Error(name+' is still active');
  }
  console.log('Lab profile verified, all outputs idle');
 }finally{await ws.disconnect()}
})().catch(e=>{console.error(e.message);process.exit(1)});
'@
  if ($LASTEXITCODE -ne 0) {throw 'No action taken. Portable OBS is busy or unverified.'}
} finally { Pop-Location }
if (-not ('IIDXLabWindow' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class IIDXLabWindow {
  private delegate bool EnumHandler(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumHandler fn,IntPtr param);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h, StringBuilder text, int max);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
  public static bool Close(uint target) {
    IntPtr main=IntPtr.Zero;
    EnumWindows(delegate (IntPtr h,IntPtr _) {
      uint pid;
      GetWindowThreadProcessId(h,out pid);
      if(pid!=target)return true;
      StringBuilder title=new StringBuilder(512);
      GetWindowText(h,title,title.Capacity);
      if(title.ToString().Contains("OBS ") && title.ToString().Contains("IIDXLab")){
        main=h;
        return false;
      }
      return true;
    },IntPtr.Zero);
    if(main==IntPtr.Zero)return false;
    uint owner;
    GetWindowThreadProcessId(main,out owner);
    return owner==target && PostMessage(main,0x10,IntPtr.Zero,IntPtr.Zero);
  }
}
'@
}
$lab.Refresh()
if($lab.HasExited -or $lab.Path -ne $expected){throw 'Lab changed; no window will be closed'}
if(-not [IIDXLabWindow]::Close($labId)){throw 'Could not identify the hidden IIDXLab window'}
if(-not $lab.WaitForExit(15000)){throw 'Portable OBS did not close in time'}
$wsPath=Join-Path $PSScriptRoot 'studio\config\obs-studio\plugin_config\obs-websocket\config.json'
$settings=Get-Content -LiteralPath $wsPath -Raw | ConvertFrom-Json
if($settings.server_port -ne 44656){throw 'Unexpected WebSocket settings. No settings were changed.'}
$settings.server_enabled=$false
$settings.server_password=''
$settings|ConvertTo-Json -Compress|Set-Content -LiteralPath $wsPath -Encoding utf8NoBOM
Write-Output 'Portable IIDXLab closed; test server disabled and temporary credential cleared'
