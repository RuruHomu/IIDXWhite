# Verify a copy of a candidate EXE, never a user's runtime. No installer is run.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Package,
 [string]$SignedOffline,
 [string]$OnlineSample
)
$ErrorActionPreference='Stop'
$pkg=(Resolve-Path -LiteralPath $Package).Path
$root=Join-Path (Split-Path -Parent $PSScriptRoot) '.verify\startup34'
$lab=Join-Path $root ('中文 测试-'+[guid]::NewGuid().ToString('N').Substring(0,10))
New-Item -ItemType Directory -Path $lab | Out-Null
$exe=Join-Path $lab 'IIDX 启动验收.exe'
$tests=Join-Path $lab '验收'
$runtime=Join-Path $tests '运行库'
Copy-Item -LiteralPath $pkg -Destination $exe
$actual=(Get-FileHash -LiteralPath $exe).Hash
Write-Output "Test copy $exe"
Write-Output "SHA-256 $actual"
$data=Join-Path $lab 'IIDX 数据'
New-Item -ItemType Directory -Path $data | Out-Null
$sentinel=Join-Path $data 'practice.json'
[IO.File]::WriteAllText($sentinel,'{"rows":[],"history":{"retained":1},"pending":[]}')
$original=(Get-FileHash -LiteralPath $sentinel).Hash
function Invoke-IsolatedSmoke {
 $before=@()
 if(Test-Path -LiteralPath $tests -PathType Container){
  $before=@(Get-ChildItem -LiteralPath $tests -Filter 'passed.json' -Recurse -File | ForEach-Object FullName)
 }
 $p=Start-Process -FilePath $exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
 if($p.ExitCode -ne 0){throw "Smoke failed in $lab"}
 $result=Get-ChildItem -LiteralPath $tests -Filter 'passed.json' -Recurse -File | Where-Object { $_.FullName -notin $before } | Select-Object -First 1
 if(!$result){throw 'No self-test result'}
 $out=Get-Content -LiteralPath $result.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
 if(!$out.ok -or !$out.noUpload -or !$out.ffmpeg -or !$out.ffprobe -or $out.charts -lt 12000){throw 'Incomplete self-test'}
 if($original -ne (Get-FileHash -LiteralPath $sentinel).Hash){throw 'Self-test touched normal data'}
}
Invoke-IsolatedSmoke
$active=@(Get-ChildItem -LiteralPath $runtime -Directory | Where-Object Name -match '^[a-f0-9]{20}$')
if($active.Count -ne 1 -or $active[0].LinkType){throw 'Unexpected runtime'}
$folder=$active[0].FullName
$hostFile=Join-Path $folder 'IIDXStudio.exe'
$marker=Join-Path $folder 'ready'
$stamp=(Get-Item -LiteralPath $marker).LastWriteTimeUtc.Ticks
$version=(Get-Item -LiteralPath $exe).VersionInfo
if($version.FileVersion -ne (Get-Item -LiteralPath $hostFile).VersionInfo.FileVersion){throw 'Version mismatch'}
Write-Output ('Cold start verified, host '+$version.FileVersion)
Invoke-IsolatedSmoke
if((Get-Item -LiteralPath $marker).LastWriteTimeUtc.Ticks -ne $stamp){throw 'A healthy cache was unnecessarily replaced'}
Write-Output 'Warm start reused the verified runtime.'
$backend=Join-Path $folder 'assistant.cjs'
$loader=Join-Path $folder 'WebView2Loader.dll'
$originalEngine=(Get-FileHash -LiteralPath $backend).Hash
$originalLoader=(Get-FileHash -LiteralPath $loader).Hash
$mutated=[IO.File]::ReadAllBytes($backend)
$mutated[0]=$mutated[0] -bxor 1
[IO.File]::WriteAllBytes($backend,$mutated)
Invoke-IsolatedSmoke
if((Get-FileHash -LiteralPath $backend).Hash -ne $originalEngine){throw 'Same-size script damage was not repaired'}
Write-Output 'Same-size script corruption was quarantined and recovered.'
Remove-Item -LiteralPath $loader
Invoke-IsolatedSmoke
if((Get-FileHash -LiteralPath $loader).Hash -ne $originalLoader){throw 'Missing WebView2 loader was not repaired'}
Write-Output 'Missing WebView2 loader was restored. Data unchanged.'
# Exercise the actual trust checks in the packaged host, including a signed
# bootstrapper that must not be accepted in place of the offline package.
$src=Join-Path $lab 'Verify.cs'
$driver=Join-Path $lab 'Verify.exe'
[IO.File]::WriteAllText($src,@'
using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
class StartupCheck {
 const BindingFlags Flags=BindingFlags.Static|BindingFlags.Public|BindingFlags.NonPublic;
 static void Expect(Action code,Type failure){
  try{code();}catch(TargetInvocationException e){
   if(e.InnerException.GetType()==failure)return;
   throw;
  }
  throw new Exception("Unexpected acceptance");
 }
 static void CheckPrompt(Type app,string folder,string scenario,string caption,bool enabled){
  using(var form=(Form)Activator.CreateInstance(app,new object[]{folder,SystemIcons.Application})){
   var button=(Button)app.GetField("install",BindingFlags.NonPublic|BindingFlags.Instance).GetValue(form);
   if(button.Text!=caption||button.Enabled!=enabled)throw new Exception("Wrong action for "+scenario);
   form.ShowInTaskbar=false;form.Opacity=0;form.Show();form.Update();
   using(var picture=new Bitmap(form.Width,form.Height)){
    form.DrawToBitmap(picture,new Rectangle(Point.Empty,form.Size));
    picture.Save(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,scenario+".png"));
   }
   form.Close();
  }
 }
 [STAThread]
 static void Main(string[] a){
  Application.EnableVisualStyles();
  var app=Assembly.LoadFrom(a[0]).GetType("IIDX.RuntimeInstaller",true);
  // Render the real native UI in memory. Never click the install button.
  string prompts=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"prompts-"+Guid.NewGuid().ToString("N").Substring(0,8));
  Directory.CreateDirectory(prompts);
  CheckPrompt(app,prompts,"online","一键安装",true);
  File.WriteAllText(Path.Combine(prompts,"WebView2.offline"),"");
  CheckPrompt(app,prompts,"offline-missing","从安装包安装",false);
  if(File.Exists(a[1]))CheckPrompt(app,Path.GetDirectoryName(a[1]),"offline","从安装包安装",true);
  Console.WriteLine("Native prompts rendered without launching an installer.");
  Action<string,bool> verify=(string file,bool offline)=>{
   using(var stream=File.OpenRead(file))
    app.GetMethod("Verify",Flags).Invoke(null,new object[]{file,stream,offline});
  };
  Func<string,bool> allowed=url=>(bool)app.GetMethod("Allowed",Flags).Invoke(null,new object[]{new Uri(url)});
  foreach(string url in new[]{"https://go.microsoft.com/fwlink/?linkid=2124703","https://msedge.sf.dl.delivery.mp.microsoft.com/file"})
   if(!allowed(url))throw new Exception("Official host blocked");
  foreach(string url in new[]{"http://go.microsoft.com/fw","https://go.microsoft.com.example.net/fw","https://name@go.microsoft.com/fw","https://dl.delivery.mp.microsoft.com.example.net/fw","https://download.microsoft.com:456/fw","file:///D:/image"})
   if(allowed(url))throw new Exception("Untrusted URL accepted");
  if(File.Exists(a[1])){
   verify(a[1],true);
   Console.WriteLine("Offline digest and Microsoft Authenticode verified.");
  }
  if(File.Exists(a[2])){
   verify(a[2],false);
   Expect(()=>verify(a[2],true),typeof(InvalidDataException));
   Console.WriteLine("Online bootstrapper signature verified. Signed wrong-file substitution rejected.");
  }
  Expect(()=>verify(a[3],false),typeof(InvalidDataException));
  var bootstrap=Assembly.LoadFrom(a[4]).GetType("IIDX.Bootstrap",true);
  var storage=bootstrap.GetMethod("CheckStorage",Flags);
  Expect(()=>storage.Invoke(null,new object[]{a[3],1L,"invalid"}),typeof(IOException));
  Expect(()=>storage.Invoke(null,new object[]{Path.GetDirectoryName(a[3]),long.MaxValue/2,"space"}),typeof(IOException));
  Console.WriteLine("Unsigned input, foreign hosts, unwritable target and insufficient space all rejected.");
 }
}
'@,[Text.UTF8Encoding]::new($false))
& "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$driver" $src
if($LASTEXITCODE -ne 0){throw 'Verification harness compilation failed.'}
if($SignedOffline){$SignedOffline=(Resolve-Path -LiteralPath $SignedOffline).Path}else{$SignedOffline='-'}
if($OnlineSample){$OnlineSample=(Resolve-Path -LiteralPath $OnlineSample).Path}else{$OnlineSample='-'}
& $driver $hostFile $SignedOffline $OnlineSample $sentinel $exe
if($LASTEXITCODE -ne 0){throw 'Startup safety checks failed.'}
Write-Output 'Passed. No external installation attempted.'
