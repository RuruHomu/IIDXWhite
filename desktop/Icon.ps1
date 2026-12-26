param([string]$Output)
Add-Type -AssemblyName System.Drawing
$sizes=@(16,24,32,48,64,128,256)
$images=foreach($n in $sizes){
 $bitmap=[Drawing.Bitmap]::new($n,$n)
 $g=[Drawing.Graphics]::FromImage($bitmap)
 $g.SmoothingMode='AntiAlias'
 $g.ScaleTransform([float]($n/64),[float]($n/64))
 $dark=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(20,39,48))
 $bright=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(121,236,210))
 $path=[Drawing.Drawing2D.GraphicsPath]::new()
 foreach($arc in @(@(1,1,180),@(35,1,270),@(35,35,0),@(1,35,90))){$path.AddArc($arc[0],$arc[1],28,28,$arc[2],90)}
 $path.CloseFigure()
 $g.FillPath($dark,$path)
 $pen=[Drawing.Pen]::new($bright,5)
 $pen.StartCap='Round';$pen.EndCap='Round'
 $g.DrawLine($pen,13,22,13,42);$g.DrawLine($pen,23,13,23,51);$g.DrawLine($pen,33,21,33,43)
 $g.FillPolygon($bright,[Drawing.Point[]]@([Drawing.Point]::new(42,20),[Drawing.Point]::new(55,32),[Drawing.Point]::new(42,44)))
 $ms=[IO.MemoryStream]::new()
 $bitmap.Save($ms,[Drawing.Imaging.ImageFormat]::Png)
 [PSCustomObject]@{Size=$n;Data=$ms.ToArray()}
 foreach($x in @($ms,$pen,$path,$bright,$dark,$g,$bitmap)){$x.Dispose()}
}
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
