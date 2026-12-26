# Reuse only the verified FFmpeg 9.0.2 shipped with the private Windows build.
# A user-supplied ffmpeg.exe is always left untouched.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$output=Join-Path $root 'ffmpeg.exe'
if(Test-Path -LiteralPath $output -PathType Leaf){return}
$runtime=Join-Path $env:LOCALAPPDATA 'IIDXWhite\Runtime'
$digest='3256173F3F8BFFD7DF12227C68ADF68025EDB1832273A9530688A7BB1ED8EDEC'
if(Test-Path -LiteralPath $runtime -PathType Container){
 foreach($dir in Get-ChildItem -LiteralPath $runtime -Directory){
  if($dir.Name -notmatch '^[a-f0-9]{20}$' -or $dir.LinkType){continue}
  $source=Join-Path $dir.FullName 'ffmpeg.exe'
  if(!(Test-Path -LiteralPath $source -PathType Leaf) -or (Get-Item -LiteralPath $source).LinkType){continue}
  if((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -eq $digest){
   [IO.File]::Copy($source,$output,$false)
   Write-Output 'Prepared FFmpeg from the installed IIDXWhite runtime.'
   return
  }
 }
}
throw '请在项目根目录放入支持 h264_nvenc 的 ffmpeg.exe，或运行一次 Windows 预发布版后再试。'
