# Cuts pieces out of the screenshots and draws numbered frames on them.
# The pictures are described in shots.json. Coordinates are pixels of the original screenshot: [x, y, width, height].
#   src   - file in the screens folder;  out - name of the finished picture in the images folder
#   crop  - which piece to take;         cut - [x1, x2]: leave out the empty middle of a wide form
#   hide  - cover personal data;         pad - white space on top for the numbers
#   marks - frames: r - area, n - number, at - where the number goes (l, r, t, b, tr, bl, br, c)
#   parts - several pieces in one picture, dir: v - one under another, h - side by side
param([string]$Only = '')
Add-Type -AssemblyName System.Drawing
$root = $PSScriptRoot
$shots = [IO.File]::ReadAllText("$root\shots.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
New-Item -ItemType Directory -Force "$root\images" | Out-Null
$red = [Drawing.Color]::FromArgb(255, 226, 35, 26)

function New-Part($s, [double]$u) {
  $src = New-Object Drawing.Bitmap "$root\screens\$($s.src)"
  $c = if ($s.crop) { $s.crop } else { @(0, 0, $src.Width, $src.Height) }
  $k = if ($s.scale) { [double]$s.scale } else { 1.0 }
  $gap = 0; if ($s.cut) { $gap = $s.cut[1] - $s.cut[0] }
  $pad = if ($s.pad) { [int]$s.pad } else { 0 }
  $w = [int](($c[2] - $gap) * $k); $h = [int]($c[3] * $k) + $pad
  if ($u -le 0) { $u = [math]::Max(0.7, $w / 1000.0) }
  $fx = { param($x) if ($s.cut -and $x -gt $s.cut[0]) { if ($x -lt $s.cut[1]) { $x = $s.cut[0] } else { $x = $x - $gap } }; ($x - $c[0]) * $k }
  $fy = { param($y) ($y - $c[1]) * $k + $pad }
  $bmp = New-Object Drawing.Bitmap $w, $h, ([Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [Drawing.Graphics]::FromImage($bmp); $g.Clear([Drawing.Color]::White)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  if ($s.cut) {
    $w1 = [int](($s.cut[0] - $c[0]) * $k); $w2 = $w - $w1
    $g.DrawImage($src, (New-Object Drawing.Rectangle 0, $pad, $w1, ($h - $pad)), $c[0], $c[1], ($s.cut[0] - $c[0]), $c[3], [Drawing.GraphicsUnit]::Pixel)
    $g.DrawImage($src, (New-Object Drawing.Rectangle $w1, $pad, $w2, ($h - $pad)), $s.cut[1], $c[1], ($c[0] + $c[2] - $s.cut[1]), $c[3], [Drawing.GraphicsUnit]::Pixel)
    $dash = New-Object Drawing.Pen ([Drawing.Color]::White), ([single](2.5 * $u)); $dash.DashPattern = [single[]](4, 4)
    $g.DrawLine($dash, $w1, $pad, $w1, $h)
  } else { $g.DrawImage($src, (New-Object Drawing.Rectangle 0, $pad, $w, ($h - $pad)), $c[0], $c[1], $c[2], $c[3], [Drawing.GraphicsUnit]::Pixel) }
  foreach ($m in @($s.hide)) { if ($m) {
    $x = & $fx $m[0]; $y = & $fy $m[1]
    $g.FillRectangle((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(255, 96, 96, 100))), [single]$x, [single]$y, [single]($m[2] * $k), [single]($m[3] * $k)) } }
  $pen = New-Object Drawing.Pen $red, ([single](3.2 * $u)); $white = New-Object Drawing.Pen ([Drawing.Color]::White), ([single](5.6 * $u))
  foreach ($m in @($s.marks)) { if ($m) {
    $r = $m.r; $x = & $fx $r[0]; $y = & $fy $r[1]; $rw = (& $fx ($r[0] + $r[2])) - $x; $rh = $r[3] * $k
    $path = New-Object Drawing.Drawing2D.GraphicsPath; $d = [math]::Min(12 * $u, [math]::Min($rw, $rh))
    $path.AddArc($x, $y, $d, $d, 180, 90); $path.AddArc($x + $rw - $d, $y, $d, $d, 270, 90); $path.AddArc($x + $rw - $d, $y + $rh - $d, $d, $d, 0, 90); $path.AddArc($x, $y + $rh - $d, $d, $d, 90, 90); $path.CloseFigure()
    $g.DrawPath($white, $path); $g.DrawPath($pen, $path) } }
  foreach ($m in @($s.marks)) { if ($m -and $m.n) {
    $r = $m.r; $x = & $fx $r[0]; $y = & $fy $r[1]; $rw = (& $fx ($r[0] + $r[2])) - $x; $rh = $r[3] * $k; $b = 32 * $u
    switch ($m.at) {
      'l' { $cx = $x - $b * 0.62; $cy = $y + $rh / 2 } 'r' { $cx = $x + $rw + $b * 0.62; $cy = $y + $rh / 2 }
      't' { $cx = $x + $rw / 2; $cy = $y - $b * 0.62 } 'b' { $cx = $x + $rw / 2; $cy = $y + $rh + $b * 0.62 }
      'tr' { $cx = $x + $rw; $cy = $y } 'bl' { $cx = $x; $cy = $y + $rh } 'br' { $cx = $x + $rw; $cy = $y + $rh } 'c' { $cx = $x + $rw / 2; $cy = $y + $rh / 2 }
      default { $cx = $x; $cy = $y } }
    $cx = [math]::Min([math]::Max($cx, $b / 2 + 2), $w - $b / 2 - 2); $cy = [math]::Min([math]::Max($cy, $b / 2 + 2), $h - $b / 2 - 2)
    $g.FillEllipse([Drawing.Brushes]::White, [single]($cx - $b / 2 - 2 * $u), [single]($cy - $b / 2 - 2 * $u), [single]($b + 4 * $u), [single]($b + 4 * $u))
    $g.FillEllipse((New-Object Drawing.SolidBrush $red), [single]($cx - $b / 2), [single]($cy - $b / 2), [single]$b, [single]$b)
    $font = New-Object Drawing.Font 'Segoe UI', ([single](18 * $u)), ([Drawing.FontStyle]::Bold), ([Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
    $g.DrawString([string]$m.n, $font, [Drawing.Brushes]::White, (New-Object Drawing.RectangleF ([single]($cx - $b)), ([single]($cy - $b + 1 * $u)), ([single]($b * 2)), ([single]($b * 2))), $sf) } }
  $g.Dispose(); $src.Dispose()
  return $bmp
}

foreach ($s in $shots) {
  if ($Only -and $s.out -notlike $Only) { continue }
  if ($s.parts) {
    $tw = 0; foreach ($p in $s.parts) { $k = if ($p.scale) { [double]$p.scale } else { 1.0 }; $cw = $p.crop[2] * $k; if ($s.dir -eq 'h') { $tw += $cw } else { $tw = [math]::Max($tw, $cw) } }
    $u = [math]::Max(0.7, $tw / 1000.0); $sp = [int](14 * $u)
    $b = @(foreach ($p in $s.parts) { New-Part $p $u })
    if ($s.dir -eq 'h') { $w = ($b | Measure-Object Width -Sum).Sum + $sp * ($b.Count - 1); $h = ($b | Measure-Object Height -Maximum).Maximum }
    else { $w = ($b | Measure-Object Width -Maximum).Maximum; $h = ($b | Measure-Object Height -Sum).Sum + $sp * ($b.Count - 1) }
    $bmp = New-Object Drawing.Bitmap ([int]$w), ([int]$h), ([Drawing.Imaging.PixelFormat]::Format24bppRgb); $g = [Drawing.Graphics]::FromImage($bmp); $g.Clear([Drawing.Color]::White); $o = 0
    foreach ($i in $b) { if ($s.dir -eq 'h') { $g.DrawImage($i, $o, 0, $i.Width, $i.Height); $o += $i.Width + $sp } else { $g.DrawImage($i, 0, $o, $i.Width, $i.Height); $o += $i.Height + $sp }; $i.Dispose() }
    $g.Dispose()
  } else { $bmp = New-Part $s 0 }
  $bmp.Save("$root\images\$($s.out).png", [Drawing.Imaging.ImageFormat]::Png)
  "$($s.out)  $($bmp.Width)x$($bmp.Height)"; $bmp.Dispose()
}
