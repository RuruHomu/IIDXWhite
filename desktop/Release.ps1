# Assemble a new, local candidate from a single self-tested Windows build.
# No publishing, profile access, credentials, installer execution or Git mutation.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory,[switch]$Windowless)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=Split-Path -Parent $PSScriptRoot
$output=[IO.Path]::GetFullPath($OutputDirectory)
if(Test-Path -LiteralPath $output){throw '请选择尚不存在的新目录，避免覆盖旧版本。'}
$pkg=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json
$version=$pkg.version
# Do not ship the old per-chart calibration rows with joined score history.
$sample=Get-Content -Raw -LiteralPath (Join-Path $root 'profile.json') -Encoding UTF8 | ConvertFrom-Json
if($sample.format -ne 'iidx34-glyphs-v2' -or $sample.digits.small.Count -ne 10 -or $sample.digits.large.Count -ne 10 -or !$sample.charts.Count){
 throw 'Expected independent recognition glyphs and a clean chart index'
}
if(($sample.PSObject.Properties.Name | Where-Object {$_ -notin @('format','digits','charts')}) -or
   ($sample.digits.PSObject.Properties.Name | Where-Object {$_ -notin @('large','small')})){throw 'Unrecognized profile metadata'}
foreach($row in $sample.charts){
 if(!$row.key -or !$row.f -or ($row.PSObject.Properties.Name|Where-Object {$_ -notin @('key','f')}) -or
    ($row.f.PSObject.Properties.Name|Where-Object {$_ -notin @('title','chart','notes')})){
  throw 'Remove personal results from the recognition templates before packaging.'
 }
}
if($version -notmatch '^\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?$'){throw 'Invalid version number'}
$base="IIDXWhite-$version-win-x64"
$setupName='MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
$setup=Join-Path $PSScriptRoot "packages\$setupName"
$doc=Join-Path $root 'dist\使用说明.txt'
if(!(Test-Path -LiteralPath $setup -PathType Leaf)){throw '先运行 desktop\Prepare-WebView2.ps1 准备微软离线包。'}
$log=Get-Content -Raw -LiteralPath (Join-Path $root 'CHANGELOG.md') -Encoding UTF8
if(!([regex]::Match($log,'(?m)^## (\S+)').Groups[1].Value -eq $version) -or
 !([IO.File]::ReadAllText($doc).Contains("$base.exe")) -or !([IO.File]::ReadAllText($doc).Contains("$base-offline.zip"))){
 throw 'Version in the changelog or the quick guide does not match the EXE.'
}
$cache=Join-Path $root '.verify'
$lab=Join-Path $cache ('release-'+[guid]::NewGuid().ToString('N').Substring(0,10))
$ordinary=Join-Path $lab '普通版'
$release=Join-Path $lab 'files'
New-Item -ItemType Directory -Path $lab,$release | Out-Null
Write-Output "Release proof directory: $lab"
Push-Location -LiteralPath $root
try{
 $results=@(& "$PSScriptRoot\Build.ps1" -SelfTest:(!$Windowless) -OutputDirectory $ordinary)
 $results | Out-File -FilePath (Join-Path $lab 'build.log') -Encoding utf8
 $stage=@($results|Where-Object {$_ -is [string] -and $_ -match '\\desktop\\packages\\build-\d{8}-\d{6}-\d{3}\\app$'})
 if($stage.Count -ne 1){throw 'Could not locate the packaging manifest'}
 $stage=$stage[0]
 $build=Split-Path -Parent $stage
 $exe=Join-Path $ordinary 'IIDX 白灯录像助手.exe'
 if((Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -ne $version -or
    (Get-Item -LiteralPath "$stage\IIDXStudio.exe").VersionInfo.ProductVersion -ne $version){throw 'Bootstrap or host version mismatch'}
 $catalog=Get-Content -Encoding utf8 -LiteralPath "$build\catalog"
 $members=@($catalog|ForEach-Object{($_ -split '\t',3)[2]})
 foreach($file in $members){
  if(!$file -or $file -match '(?i)(?:^|\\)(?:\.verify|test|tests|fixture|clips|IIDX 数据|userdata|cookies|practice[^\\]*|upload-receipts\.json|retention\.json|areas\.user\.json|daily\.csv|mock\.html)(?:$|\\)|\.(?:log|bak|mp4|mkv|webm|mov|pfx|key|dpapi|tmp)$'){throw "Unexpected package member $file"}
 }
 foreach($file in 'catalog.cjs','inf-reader.cjs','inf-result.cjs','inf-signals.cjs','inf-signals.json','inf-course.cjs','inf-class.cjs','inf-class.json','retention.cjs','scan-report.cjs','legacy-reader.cjs','classic-panel.cjs','classic-panel.json','legacy-ribbon.cjs','legacy-ribbon.json','transition-panel.cjs','gameplay-check.cjs','gameplay-check.json','songs.json','sessions.cjs','boundary-level.cjs','boundary-level.json','generations.cjs','generations.json','mode-select.cjs','mode-select.json','course.cjs','course-rank.cjs','course-rank.json','goukaku.cjs','CHANGELOG.md','player.cjs','obs-video.cjs','obs-credential.cjs','result-reader.cjs','result-features.json','web\workbench.html','bili-settings.cjs','audio-check.cjs','clip-identity.cjs','licenses\sources.txt'){
  if($members -notcontains $file){throw "Missing package member $file"}
 }
 $setupHash=(Get-FileHash -LiteralPath $setup).Hash
 if($setupHash -ne [IO.File]::ReadAllText("$build\offlineDigest").Trim()){throw 'The signed installer was replaced'}
 $name="$base.exe"
 Copy-Item -LiteralPath $exe -Destination (Join-Path $release $name)
 $readme=Join-Path $release 'README.zh-CN.txt'
 [IO.File]::WriteAllText($readme,([IO.File]::ReadAllText($doc) -replace '\r?\n',"`r`n"),[Text.UTF8Encoding]::new($true))
 # Both EXEs contain compressed data. Copy them directly into a single
 # archive instead of writing a second staging folder or expanding the files.
 $zip=Join-Path $release "$base-offline.zip"
 $archive=[IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
 try{
  foreach($inputFile in (Join-Path $release $name),$setup){
   [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$inputFile,[IO.Path]::GetFileName($inputFile),[IO.Compression.CompressionLevel]::NoCompression)
  }
  [void]$archive.CreateEntry('WebView2.offline')
  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$readme,'README.zh-CN.txt')
  foreach($text in Get-ChildItem -LiteralPath "$stage\licenses" -Recurse -File | Sort-Object FullName){
   $entry=$text.FullName.Substring($stage.Length+1).Replace('\','/')
   [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$text.FullName,$entry,[IO.Compression.CompressionLevel]::Optimal)
  }
 }finally{$archive.Dispose()}
 $sums=foreach($f in "$base.exe","$base-offline.zip",'README.zh-CN.txt'){
   (Get-FileHash -LiteralPath (Join-Path $release $f)).Hash.ToLowerInvariant()+'  '+$f
 }
 [IO.File]::WriteAllLines((Join-Path $release 'SHA256SUMS.txt'),[string[]]$sums,[Text.Encoding]::ASCII)
 if($Windowless){
  # During an active recording, don't create even a transparent WinForms window.
  # Read the exact embedded resources, then test only the isolated bundled engine.
  & "$PSScriptRoot\Test-Embedded.ps1" -Bundle $exe -BuildDirectory $build
  & node "$PSScriptRoot\windowless.cjs" $stage $lab
  if($LASTEXITCODE -ne 0){throw 'Windowless engine verification failed'}
 }else{
  $proof=Get-ChildItem -LiteralPath "$build\验收" -Recurse -File -Filter passed.json | Select-Object -First 1
  if(!$proof){throw 'Missing smoke report'}
  Copy-Item -LiteralPath $proof.FullName -Destination (Join-Path $lab 'smoke.json')
 }
 Copy-Item -LiteralPath "$build\catalog","$build\revision" -Destination $lab
 $info=[ordered]@{version=$version;windowless=[bool]$Windowless;build=$build;memberCount=$members.Count;setupHash=$setupHash;files=$sums}
 if(Test-Path -LiteralPath (Join-Path $root '.git')){
  $info.gitBase=git rev-parse HEAD
  $info.uncommitted=[bool](git status --porcelain)
  $info.sourceTag=git tag --points-at HEAD
 }
 $info | ConvertTo-Json -Depth 4 | Out-File -Encoding utf8 -FilePath (Join-Path $lab 'build-info.json')
 & "$PSScriptRoot\Test-Distribution.ps1" -ReleaseDirectory $release -VerifyOnly
 New-Item -ItemType Directory -Path $output -ErrorAction Stop | Out-Null
 foreach($item in Get-ChildItem -LiteralPath $release -File){[IO.File]::Copy($item.FullName,(Join-Path $output $item.Name),$false)}
 Write-Output "Local candidate: $output"
 $sums
}finally{Pop-Location}
