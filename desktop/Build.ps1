[CmdletBinding()]
param([switch]$Fixture,[switch]$StageOnly,[switch]$SelfTest,[string]$OutputDirectory)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if($OutputDirectory){$OutputDirectory=[IO.Path]::GetFullPath($OutputDirectory)}
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
if(!(Test-Path -LiteralPath (Join-Path $root 'ffmpeg.exe') -PathType Leaf)){
 & "$PSScriptRoot\Prepare-FFmpeg.ps1"
}
$packages=Join-Path $PSScriptRoot 'packages'
$dist=if($OutputDirectory){$OutputDirectory}else{Join-Path $root 'dist'}
New-Item -ItemType Directory -Force -Path $packages | Out-Null
$ver='1.0.4402.50'
$sdk=Join-Path $packages 'webview2'
$archive=Join-Path $packages 'webview2.zip'
if(!(Test-Path -LiteralPath $archive)){
 Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$ver/microsoft.web.webview2.$ver.nupkg" -OutFile $archive
}
if((Get-FileHash -LiteralPath $archive).Hash -ne 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'){throw 'WebView2 SDK verification failed'}
if(!(Test-Path -LiteralPath "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll")){
 Expand-Archive -LiteralPath $archive -DestinationPath $sdk -Force
}
if(!(Test-Path -LiteralPath "$packages\Node-LICENSE")){
 $version=node --version
 $nodeZip=Join-Path $packages 'node-licenses.zip'
 Invoke-WebRequest -Uri "https://nodejs.org/dist/$version/node-$version-win-x64.zip" -OutFile $nodeZip
 $z=[IO.Compression.ZipFile]::OpenRead($nodeZip)
 try{ [IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry("node-$version-win-x64/LICENSE"),(Join-Path $packages 'Node-LICENSE'),$true) }finally{ $z.Dispose() }
}
if(!(Test-Path -LiteralPath "$packages\FFmpeg-GPL-3.0")){
 Invoke-WebRequest -Uri 'https://www.gnu.org/licenses/gpl-3.0.txt' -OutFile "$packages\FFmpeg-GPL-3.0"
}
$lgpl=Join-Path $packages 'LGPL-2.1.txt'
if(!(Test-Path -LiteralPath $lgpl -PathType Leaf)){
 $license='https://raw.githubusercontent.com/spdx/license-list-data/main/text/LGPL-2.1-only.txt'
 Invoke-WebRequest -Uri $license -OutFile $lgpl
}
if((Get-FileHash -LiteralPath $lgpl).Hash -ne '5749785C8BDEFAFCB5D798270ED0A967036FE2CA63DCEDADE1627565DFEF81D2'){
 throw 'LGPL document changed. Check the license in the build cache before packaging.'
}
$build=Join-Path $packages ('build-'+[datetime]::Now.ToString('yyyyMMdd-HHmmss-fff'))
$stage=Join-Path $build 'app'
$compiler="$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
node .\desktop\stage.cjs $stage
if($LASTEXITCODE -ne 0){throw 'Resource assembly failed'}
$icon=Join-Path $build 'IIDX.ico'
& "$PSScriptRoot\Icon.ps1" $icon
$common=@('/nologo','/target:winexe','/platform:x64','/codepage:65001','/optimize+','/reference:System.Windows.Forms.dll,System.Drawing.dll',"/win32icon:$icon")
$inputs=@('desktop\Program.cs','desktop\Studio.cs','desktop\Bridge.cs','desktop\Recycle.cs','desktop\Publisher.cs','desktop\Smoke.cs','desktop\RuntimeInstaller.cs')
# The online bootstrapper and the standalone package use the same internal
# product name. Bind the latter to the exact Microsoft download for this build.
$offlinePath=Join-Path $packages 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
if(Test-Path -LiteralPath $offlinePath -PathType Leaf){
 if(!(Test-Path -LiteralPath ($offlinePath+'.sha256') -PathType Leaf)){throw 'Re-run desktop/Prepare-WebView2.ps1 to verify the offline installer'}
 $signed=Get-AuthenticodeSignature -LiteralPath $offlinePath
 $digest=(Get-FileHash -LiteralPath $offlinePath -Algorithm SHA256).Hash
 if($digest -ne [IO.File]::ReadAllText($offlinePath+'.sha256').Trim() -or $signed.Status -ne 'Valid' -or
    $signed.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne 'Microsoft Corporation' -or
    $signed.SignerCertificate.Subject -notmatch '(?:^|, )O=Microsoft Corporation(?:,|$)' -or
    (Get-Item -LiteralPath $offlinePath).Length -lt 20MB){
   throw 'WebView2 offline installer changed or signature invalid. Run desktop/Prepare-WebView2.ps1 again.'
 }
 [IO.File]::WriteAllText("$build\offlineDigest",$digest,[Text.Encoding]::ASCII)
 $inputs+="/resource:$build\offlineDigest,offlineDigest"
}
if($Fixture){
 $inputs+=@('/define:IIDX_FIXTURE','test\bili\Fixture.cs')
 Copy-Item -LiteralPath 'test\bili\mock.html' -Destination $stage
 $backend=Join-Path $stage 'assistant.cjs'
 $text=[IO.File]::ReadAllText($backend)
 if(!$text.Contains('const obsPort=obsTest?44656:4455;')){throw 'Cannot isolate the OBS lab port'}
 [IO.File]::WriteAllText($backend,$text.Replace('const obsPort=obsTest?44656:4455;','const obsPort=44656;'))
}
& $compiler @common "/out:$stage\IIDXStudio.exe" '/reference:System.Web.Extensions.dll' '/reference:System.Security.dll' "/reference:$stage\Microsoft.Web.WebView2.Core.dll" "/reference:$stage\Microsoft.Web.WebView2.WinForms.dll" @inputs
if($LASTEXITCODE -ne 0){throw 'Host compilation failed'}
Write-Output $stage
if($Fixture -or $StageOnly){return}
$catalog=Join-Path $build 'catalog'
$entries=foreach($f in Get-ChildItem -LiteralPath $stage -Recurse -File -Force){
 $relative=$f.FullName.Substring($stage.Length+1)
 ((Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant(),$f.Length,$relative) -join [char]9
}
[IO.File]::WriteAllLines($catalog,[string[]]$entries,[Text.UTF8Encoding]::new($false))
$payload=Join-Path $build 'assets.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$payload,[IO.Compression.CompressionLevel]::Optimal,$false)
$hash=(Get-FileHash -LiteralPath $payload).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$build\revision",$hash,[Text.UTF8Encoding]::new($false))
$app=Join-Path $build 'IIDX 白灯录像助手.exe'
$bootstrapArgs=$common -replace '^/platform:x64$','/platform:anycpu'
& $compiler @bootstrapArgs "/out:$app" '/reference:System.IO.Compression.dll' "/resource:$payload,payload" "/resource:$build\revision,revision" "/resource:$catalog,catalog" 'desktop\Bootstrap.cs'
if($LASTEXITCODE -ne 0){throw 'EXE compilation failed'}
if($SelfTest){
 $proc=Start-Process -FilePath $app -ArgumentList '--self-test' -Wait -PassThru -WindowStyle Hidden
 if($proc.ExitCode -ne 0){throw "EXE self-test failed; see $build"}
 $proof=Get-ChildItem -LiteralPath "$build\验收" -Filter 'passed.json' -Recurse -File | Select-Object -First 1
 if(!$proof){throw 'Missing test result'}
 Get-Content -LiteralPath $proof.FullName
}
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$final=Join-Path $dist 'IIDX 白灯录像助手.exe'
Copy-Item -LiteralPath $app -Destination $final -Force
Get-FileHash -LiteralPath $final | Format-List
Get-Item -LiteralPath $final | Select-Object Name,Length
