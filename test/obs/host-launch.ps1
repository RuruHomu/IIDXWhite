# Tests use a metadata-only library as the installation sample, and an
# isolated console entry point. Neither OBS nor the desktop UI ever starts.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
$work=Join-Path $root '.verify\obs14'
$room=Join-Path $work ([Guid]::NewGuid().ToString('N'))
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$refs=Join-Path $root 'desktop\packages\webview2\lib\net462'
$bin=Join-Path $room 'Steam Library\steamapps\common\OBS Studio\bin\64bit'
$source=Join-Path $room 'Tests.cs'
$runner=Join-Path $room 'HostLaunchTests.exe'
$metadata=Join-Path $room 'Metadata.cs'
$fixture=Join-Path $bin 'obs64.exe'
[void][IO.Directory]::CreateDirectory($bin)
try{
 [IO.File]::WriteAllText($metadata,'[assembly:System.Reflection.AssemblyProduct("OBS Studio")] internal static class MetadataOnly {}')
 & $compiler /nologo /target:library "/out:$fixture" $metadata
 if($LASTEXITCODE -ne 0){throw 'Metadata-only fixture compilation failed'}
 $cases=@'
using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
namespace IIDX {
 static class ObsHostTests {
  static int count=0;
  static void Verify(bool condition,string name){
   if(!condition)throw new Exception(name);
   count++;
  }
  static void Rejected(Action run,string name){
   try{run();}catch(InvalidOperationException){count++;return;}
   throw new Exception(name);
  }
  static int Main(){
   try{
    var launcher=new ObsLauncher();
    var none=new string[0];
    string root=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"Steam Library\steamapps\common\OBS Studio");
    string bin=Path.Combine(root,@"bin\64bit"),exe=Path.Combine(bin,"obs64.exe");
    Func<string> noPicker=()=>{throw new Exception("picker opened");};
    Action<string> noSave=s=>{throw new Exception("wrote location");};
    Action<ProcessStartInfo> noStart=p=>{throw new Exception("unexpected launch");};
    ProcessStartInfo last=null;int starts=0;
    Action<ProcessStartInfo> record=p=>{starts++;last=p;};
    Verify(launcher.Launch(()=>true,null,noPicker,noStart,noSave)=="running","existing OBS");
    Verify(launcher.Launch(()=>false,none,()=>null,noStart,noSave)=="cancelled","picker cancelled");
    Verify(ObsLauncher.Executable(exe)==null,"missing installation files");
    foreach(var dll in new[]{"obs.dll","obs-frontend-api.dll"})File.WriteAllText(Path.Combine(bin,dll),"");
    Verify(ObsLauncher.Executable(root)==exe,"install root");
    Verify(ObsLauncher.Executable(exe)==exe,"explicit executable");
    Verify(ObsLauncher.Executable("\""+exe+"\"")==exe,"quoted app path");
    Verify(ObsLauncher.Executable(root.Replace('\\','/'))==exe,"Steam registry slash style");
    foreach(var invalid in new[]{null,"",@"bin\64bit\obs64.exe",@"\\server\share\obs64.exe",exe+" --multi",
       exe+":bad",exe+"\" --startrecording",Path.Combine(bin,"cmd.exe")})
     Verify(ObsLauncher.Executable(invalid)==null,"invalid path");
    Verify(launcher.Launch(()=>false,new[]{null,"bogus",root},noPicker,record,noSave)=="started","automatic lookup");
    Verify(starts==1&&last.FileName==exe&&last.WorkingDirectory==bin,"exact path and cwd");
    Verify(!last.UseShellExecute&&last.CreateNoWindow&&last.Arguments==""&&last.Verb=="","empty arguments and no shell");
    bool nowRunning=false;
    Verify(launcher.Launch(()=>nowRunning,none,()=>{nowRunning=true;return exe;},noStart,noSave)=="running","late OBS launch");
    string cached=null;
    Verify(launcher.Launch(()=>false,none,()=>{
     Rejected(()=>launcher.Launch(()=>false,none,noPicker,noStart,noSave),"nested request");return exe;
    },record,s=>cached=s)=="started"&&cached==exe&&starts==2,"picked executable");
    Rejected(()=>launcher.Launch(()=>false,none,()=>root,noStart,noSave),"picker must name the exe");
    Rejected(()=>launcher.Launch(()=>false,none,()=>exe,p=>{throw new IOException();},noSave),"failed spawn");
    Verify(launcher.Launch(()=>false,new[]{cached},noPicker,record,noSave)=="started"&&starts==3,"retry from cached path");
    File.Copy(Assembly.GetExecutingAssembly().Location,exe,true);
    Verify(ObsLauncher.Executable(exe)==null,"renamed unrelated executable");
    Console.WriteLine("PASS "+count+" checks. All OBS process, start, picker and persistence calls are fakes.");
    return 0;
   }catch(Exception e){Console.Error.WriteLine(e);return 1;}
  }
 }
}
'@
 [IO.File]::WriteAllText($source,$cases)
 $inputs=foreach($unit in 'Program','Studio','Bridge','Publisher','Smoke','RuntimeInstaller','Recycle'){Join-Path $root "desktop\$unit.cs"}
 $options=@('/nologo','/target:exe','/platform:x64','/codepage:65001','/main:IIDX.ObsHostTests',"/out:$runner",
  '/reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll,System.Security.dll',
  "/reference:$refs\Microsoft.Web.WebView2.Core.dll","/reference:$refs\Microsoft.Web.WebView2.WinForms.dll")
 & $compiler @options $source @inputs
 if($LASTEXITCODE -ne 0){throw 'OBS launch test compilation failed'}
 $start=[Diagnostics.ProcessStartInfo]::new($runner)
 $start.UseShellExecute=$false
 $start.CreateNoWindow=$true
 $start.WindowStyle=[Diagnostics.ProcessWindowStyle]::Hidden
 $start.RedirectStandardOutput=$true
 $start.RedirectStandardError=$true
 $child=[Diagnostics.Process]::Start($start)
 try{
  $stdout=$child.StandardOutput.ReadToEnd()
  $stderr=$child.StandardError.ReadToEnd()
  $child.WaitForExit()
  if($child.ExitCode -ne 0){throw $stderr}
  Write-Output $stdout.Trim()
 }finally{$child.Dispose()}
}finally{
 # Discard only the named test files created in this unique test directory.
 $resolved=(Resolve-Path -LiteralPath $room).ProviderPath
 if($resolved -ne $room -or -not $resolved.StartsWith($work+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected test path'}
 foreach($file in @($runner,$source,$metadata,$fixture,(Join-Path $bin 'obs.dll'),(Join-Path $bin 'obs-frontend-api.dll'))){
  if(Test-Path -LiteralPath $file -PathType Leaf){Remove-Item -LiteralPath $file -Force}
 }
 $folder=$bin
 while($folder.StartsWith($resolved,[StringComparison]::OrdinalIgnoreCase)){
  [IO.Directory]::Delete($folder,$false)
  $folder=[IO.Path]::GetDirectoryName($folder)
 }
}
