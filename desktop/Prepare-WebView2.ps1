# Downloads the original offline Evergreen x64 installer. It never runs it.
# https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$packages=Join-Path $PSScriptRoot 'packages'
New-Item -ItemType Directory -Path $packages -Force | Out-Null
$name='MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
$target=Join-Path $packages $name
$partial=Join-Path $packages ('download-'+[guid]::NewGuid().ToString('N')+'.exe')
$start=[Uri]'https://go.microsoft.com/fwlink/?linkid=2124701'
$uri=$start
$previous=[Net.ServicePointManager]::SecurityProtocol
try {
 [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
 for($redirects=0;$redirects -lt 6;$redirects++) {
  if ($uri.Scheme -ne 'https' -or !$uri.IsDefaultPort -or $uri.UserInfo -or
      ($uri.DnsSafeHost -ne 'go.microsoft.com' -and $uri.DnsSafeHost -ne 'download.microsoft.com' -and
      !$uri.DnsSafeHost.EndsWith('.dl.delivery.mp.microsoft.com',[StringComparison]::OrdinalIgnoreCase))) {
    throw 'Unexpected Microsoft download location.'
  }
  $request=[Net.HttpWebRequest]::Create($uri)
  $request.AllowAutoRedirect=$false
  $request.Timeout=40000
  $request.ReadWriteTimeout=60000
  $response=$request.GetResponse()
  try {
   if([int]$response.StatusCode -in 301,302,303,307,308) {
    $uri=[Uri]::new($uri,$response.Headers['Location'])
    continue
   }
   if([int]$response.StatusCode -ne 200 -or [IO.Path]::GetFileName($uri.AbsolutePath) -ine $name -or
      $response.ContentLength -lt 20MB -or $response.ContentLength -gt 512MB) {
    throw 'Unexpected WebView2 x64 installer response.'
   }
   $stream=$response.GetResponseStream()
   $out=[IO.File]::Open($partial,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
   try {
    $stream.CopyTo($out)
    if($out.Length -ne $response.ContentLength){throw 'Incomplete offline installer download.'}
   } finally {
    $out.Dispose()
    $stream.Dispose()
   }
   break
  } finally {$response.Dispose()}
 }
 if(!(Test-Path -LiteralPath $partial -PathType Leaf)){throw 'Too many redirects.'}
 $signature=Get-AuthenticodeSignature -LiteralPath $partial
 if($signature.Status -ne 'Valid' -or
    $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne 'Microsoft Corporation' -or
    $signature.SignerCertificate.Subject -notmatch '(?:^|, )O=Microsoft Corporation(?:,|$)'){
   throw 'Invalid Microsoft signature. No file will be installed or bundled.'
 }
 $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $partial).Hash
 Copy-Item -LiteralPath $partial -Destination $target -Force
 [IO.File]::WriteAllText($target+'.sha256',$hash,[Text.Encoding]::ASCII)
 Write-Output "Signed Microsoft WebView2 x64 installer verified ($hash)"
 Get-Item -LiteralPath $target | Select-Object FullName,Length
} finally {
 [Net.ServicePointManager]::SecurityProtocol=$previous
 if(Test-Path -LiteralPath $partial -PathType Leaf){Remove-Item -LiteralPath $partial}
}
