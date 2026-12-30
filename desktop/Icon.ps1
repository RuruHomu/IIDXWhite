param([string]$Output)
Add-Type -AssemblyName System.Drawing
$sizes=@(16,24,32,48,64,128,256)
$source=[Drawing.Bitmap]::new((Join-Path $PSScriptRoot '..\mascot.png'))
try {
 $images=foreach($n in $sizes){
  $bitmap=[Drawing.Bitmap]::new($n,$n,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g=[Drawing.Graphics]::FromImage($bitmap)
  $ms=[IO.MemoryStream]::new()
  try {
   $g.CompositingMode=[Drawing.Drawing2D.CompositingMode]::SourceCopy
   $g.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
   $g.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::HighQuality
   $g.Clear([Drawing.Color]::Transparent)
   $g.DrawImage($source,[Drawing.Rectangle]::new(0,0,$n,$n))
   $bitmap.Save($ms,[Drawing.Imaging.ImageFormat]::Png)
   [PSCustomObject]@{Size=$n;Data=$ms.ToArray()}
  } finally { $ms.Dispose();$g.Dispose();$bitmap.Dispose() }
 }
} finally { $source.Dispose() }
$w=[IO.BinaryWriter]::new([IO.File]::Create($Output))
try{
 $w.Write([uint16]0);$w.Write([uint16]1);$w.Write([uint16]$images.Count)
 $offset=6+16*$images.Count
 foreach($im in $images){
  $w.Write([byte]($im.Size%256));$w.Write([byte]($im.Size%256));$w.Write([uint16]0)
  $w.Write([uint16]1);$w.Write([uint16]32);$w.Write([uint32]$im.Data.Length);$w.Write([uint32]$offset)
  $offset+=$im.Data.Length
 }
 foreach($im in $images){$w.Write([byte[]]$im.Data)}
}finally{$w.Dispose()}
