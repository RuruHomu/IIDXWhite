# Compare the resources inside the just-built bootstrap with the staged files.
# No entry point, form, bundled installer, OBS instance or user profile is opened.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Bundle,[Parameter(Mandatory)][string]$BuildDirectory)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$path=(Resolve-Path -LiteralPath $Bundle).Path
$stage=Join-Path $BuildDirectory 'app'
$assembly=[Reflection.Assembly]::LoadFile($path)
function Get-StreamDigest([IO.Stream]$InputStream){
 $sha=[Security.Cryptography.SHA256]::Create()
 try{return [BitConverter]::ToString($sha.ComputeHash($InputStream)).Replace('-','').ToLowerInvariant()}
 finally{$sha.Dispose()}
}
foreach($field in 'revision','catalog'){
 $stream=$assembly.GetManifestResourceStream($field)
 try{
  if((Get-StreamDigest $stream) -ne (Get-FileHash -LiteralPath (Join-Path $BuildDirectory $field)).Hash){
   throw "Embedded $field does not match the build"
  }
 }finally{$stream.Dispose()}
}
$index=@{}
foreach($line in Get-Content -LiteralPath (Join-Path $BuildDirectory 'catalog') -Encoding UTF8){
 $sha,$len,$name=$line -split [char]9,3
 if(!$name -or $index.ContainsKey($name)){throw 'Invalid resource name'}
 $index[$name]=@{hash=$sha;length=[long]$len}
}
$count=$index.Count
$payload=$assembly.GetManifestResourceStream('payload')
try{
 if((Get-StreamDigest $payload) -ne [IO.File]::ReadAllText((Join-Path $BuildDirectory 'revision')).Trim()){
  throw 'Embedded payload digest mismatch'
 }
 $payload.Position=0
 $zip=[IO.Compression.ZipArchive]::new($payload,[IO.Compression.ZipArchiveMode]::Read,$true)
 try{
  foreach($member in $zip.Entries){
   $name=$member.FullName.Replace('/','\')
   if($name.EndsWith('\') -and $member.Length -eq 0){continue}
   if(!$index.ContainsKey($name) -or $name -match '(^|\\)\.\.(\\|$)|:|^\\'){throw "Unexpected member $name"}
   $item=$index[$name]
   $data=$member.Open()
   try{
    if($member.Length -ne $item.length -or (Get-StreamDigest $data) -ne $item.hash){
     throw "Bad member $name"
    }
   }finally{$data.Dispose()}
   $index.Remove($name)
  }
 }finally{$zip.Dispose()}
}finally{$payload.Dispose()}
if($index.Count){throw 'Missing embedded files'}
Write-Output "Verified $count embedded files without launching the desktop window."
