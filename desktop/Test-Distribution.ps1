# Offline release integrity check. May be copied to a clean PC on its own.
# Leave out -VerifyOnly to run the real application self-test, never an installer.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$ReleaseDirectory,
 [string]$Media,
 [string]$TestDirectory,
 [switch]$CpuNormal,
 [switch]$VerifyOnly
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dir=(Resolve-Path -LiteralPath $ReleaseDirectory).Path
$manifest=Get-Content -LiteralPath (Join-Path $dir 'SHA256SUMS.txt') -Encoding UTF8
$hashes=@{}
foreach($line in $manifest){
 if($line -notmatch '^([a-fA-F0-9]{64})  ([a-zA-Z0-9_.-]+)$'){throw 'Invalid SHA-256 row'}
 $name=$Matches[2];$hash=$Matches[1]
 if($hashes.ContainsKey($name) -or $name -match '\.\.'){throw 'Unexpected filename'}
 if((Get-FileHash -LiteralPath (Join-Path $dir $name) -Algorithm SHA256).Hash -ne $hash){throw "File mismatch $name"}
 $hashes[$name]=$hash
}
$names=@($hashes.Keys | Where-Object {$_ -match '^IIDXWhite-\d+\.\d+\.\d+(-[a-z]+\.\d+)?-win-x64\.exe$'})
if($names.Count -ne 1 -or $hashes.Count -ne 3){throw 'Incomplete or ambiguous release'}
$exe=$names[0]
$zip=$exe.Replace('.exe','-offline.zip')
if(!$hashes.ContainsKey($zip) -or !$hashes.ContainsKey('README.zh-CN.txt')){throw 'Wrong archive or readme'}
$version=$exe.Substring(10) -replace '-win-x64\.exe$',''
if((Get-Item -LiteralPath (Join-Path $dir $exe)).VersionInfo.ProductVersion -ne $version){throw 'Product version mismatch'}
$setup='MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
$required=@($exe,'README.zh-CN.txt','WebView2.offline',$setup,'licenses/WebView2-LICENSE.txt','licenses/WebView2-NOTICE.txt','licenses/FFmpeg-GPL-3.0.txt','licenses/LGPL-2.1.txt','licenses/Node-LICENSE.txt','licenses/sources.txt')
$archive=[IO.Compression.ZipFile]::OpenRead((Join-Path $dir $zip))
$entries=@{}
try{
 foreach($member in $archive.Entries){
  $n=$member.FullName.Replace('\','/')
  if($n -match '[:\\]|(^|/)\.{1,2}(/|$)|^/|//|[. ]($|/)' -or $entries.ContainsKey($n)){throw "Invalid archive name $n"}
  if($required -notcontains $n -and $n -notmatch '^licenses/npm/[a-z0-9@._-]+/(license|licence|copying|notice)[a-z0-9_.-]*$'){throw "Unexpected ZIP member $n"}
  $entries[$n]=$member
 }
 foreach($n in $required){if(!$entries.ContainsKey($n)){throw "Missing ZIP item $n"}}
 if($entries['WebView2.offline'].Length -ne 0 -or $entries[$setup].Length -lt 20MB){throw 'Invalid offline component'}
 foreach($n in $exe,'README.zh-CN.txt',$setup){
  $inputStream=$entries[$n].Open()
  $sha=[Security.Cryptography.SHA256]::Create()
  try{$h=[BitConverter]::ToString($sha.ComputeHash($inputStream)).Replace('-','')}finally{$sha.Dispose();$inputStream.Dispose()}
  if($n -eq $setup){$installerHash=$h}
  elseif($h -ne $hashes[$n]){throw "Archive does not match the regular package $n"}
 }
 Write-Output "Release $version verified. EXE, ZIP and README hashes match. $($entries.Count) offline package members."
 if($VerifyOnly){return}
 if($Media){
  $Media=(Resolve-Path -LiteralPath $Media).Path
  if($Media -notmatch '^[a-zA-Z]:\\.+\.(mp4|mkv|mov|flv|ts|m4v|webm)$'){throw 'Use an existing local recording'}
  $original=(Get-FileHash -LiteralPath $Media).Hash
 }
 if(!$TestDirectory){$TestDirectory=Join-Path $env:TEMP ('IIDX 34 '+[guid]::NewGuid().ToString('N').Substring(0,8))}
 $lab=[IO.Path]::GetFullPath($TestDirectory)
 if(Test-Path -LiteralPath $lab){throw 'Use a new, empty verification path'}
 $offline=Join-Path $lab 'offline'
 $normal=Join-Path $lab 'normal'
 New-Item -ItemType Directory -Path $offline,$normal | Out-Null
 Copy-Item -LiteralPath (Join-Path $dir $exe) -Destination $normal
 foreach($n in $entries.Keys){
  $dest=[IO.Path]::GetFullPath((Join-Path $offline $n))
  if(!$dest.StartsWith($offline+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'ZIP path escaped the test directory'}
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
  [IO.Compression.ZipFileExtensions]::ExtractToFile($entries[$n],$dest,$false)
 }
}finally{$archive.Dispose()}
$signature=Get-AuthenticodeSignature -LiteralPath (Join-Path $offline $setup)
if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|, )O=Microsoft Corporation(?:,|$)'){throw 'Unconfirmed Microsoft signature'}
$info=[ordered]@{version=$version;hashes=$hashes;installerHash=$installerHash;signature=$signature.Status.ToString();windowsBuild=[Environment]::OSVersion.Version.ToString();os64=[Environment]::Is64BitOperatingSystem;framework=[Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full','Release',0);preinstalledRuntime=@();installedNothing=$true;sessions=@()}
foreach($reg in 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients','HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients'){
 if(Test-Path -LiteralPath $reg){
  foreach($key in Get-ChildItem -LiteralPath $reg){
   $entry=Get-ItemProperty -LiteralPath $key.PSPath
   if($entry.name -match 'WebView2'){$info.preinstalledRuntime+=@($entry.pv)}
  }
 }
}
$proof=Join-Path $lab 'verification.json'
Write-Output "Verification data: $lab"
try{
 foreach($item in $normal,$offline){
  $file=Join-Path $item $exe
  if((Get-FileHash -LiteralPath $file).Hash -ne $hashes[$exe]){throw 'Modified test candidate'}
  $arguments='--self-test'
  if($Media){$arguments+=' --media "'+$Media+'"'}
  $software=$CpuNormal -and $item -eq $normal
  $priorCuda=[Environment]::GetEnvironmentVariable('CUDA_VISIBLE_DEVICES','Process')
  try{
   # Restrict only this test process tree. Never modify machine or user settings.
   if($software){$env:CUDA_VISIBLE_DEVICES='-1'}
   $proc=Start-Process -FilePath $file -WorkingDirectory $item -ArgumentList $arguments -PassThru -Wait -WindowStyle Hidden
  }finally{
   if($software){[Environment]::SetEnvironmentVariable('CUDA_VISIBLE_DEVICES',$priorCuda,'Process')}
  }
  $pass=@(Get-ChildItem -LiteralPath $item -File -Filter 'passed.json' -Recurse)
  if($proc.ExitCode -ne 0 -or $pass.Count -ne 1){throw "Smoke check incomplete in $item. Check the local application log. No installer was started."}
  $v=Get-Content -Raw -LiteralPath $pass[0].FullName -Encoding UTF8 | ConvertFrom-Json
  if(!$v.ok -or !$v.noUpload -or !$v.ffmpeg -or !$v.ffprobe -or $v.charts -le 0 -or @($v.ocr).Count -ne 2){throw 'Missing local components'}
  if($Media -and (!$v.media.ok -or !$v.media.exported)){throw 'No successful real clip'}
  if($software -and ($v.nvenc -or $v.codec -ne 'libx264')){throw 'CPU fallback not verified'}
  $info.sessions+=@([ordered]@{package=(Split-Path -Leaf $item);cudaHidden=[bool]$software;result=$v})
  Write-Output "Self-test passed: $(Split-Path -Leaf $item)"
 }
 if($Media){
  $regularProof=$info.sessions[0].result.media.clips|ConvertTo-Json -Depth 6 -Compress
  $offlineProof=$info.sessions[1].result.media.clips|ConvertTo-Json -Depth 6 -Compress
  $info.matchingClips=$regularProof -eq $offlineProof
  if(!$info.matchingClips){throw 'Ordinary and offline builds returned different clip decisions'}
  $info.sourceUnchanged=$original -eq (Get-FileHash -LiteralPath $Media).Hash
  if(!$info.sourceUnchanged){throw 'The reference recording changed'}
 }
}finally{$info|ConvertTo-Json -Depth 10|Out-File -LiteralPath $proof -Encoding UTF8}
