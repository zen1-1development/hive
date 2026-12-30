# Turns the logo and banner into the files Hive needs.
# The artwork itself is never redrawn: the H is cut out of the logo and resized.
param([Parameter(Mandatory)][string]$Logo, [Parameter(Mandatory)][string]$Banner, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, WindowsBase
New-Item -ItemType Directory -Force $Out | Out-Null

function Read-Picture([string]$File) {
  $s = [IO.File]::OpenRead($File)
  try { [Windows.Media.Imaging.BitmapDecoder]::Create($s, 'PreservePixelFormat', 'OnLoad').Frames[0] } finally { $s.Dispose() }
}
function Get-Png($Visual, [int]$W, [int]$H) {
  $r = New-Object Windows.Media.Imaging.RenderTargetBitmap $W, $H, 96, 96, ([Windows.Media.PixelFormats]::Pbgra32)
  $r.Render($Visual)
  $e = New-Object Windows.Media.Imaging.PngBitmapEncoder
  $e.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($r))
  $m = New-Object IO.MemoryStream
  $e.Save($m)
  , $m.ToArray()
}
function New-Drawing([scriptblock]$Draw) {
  $v = New-Object Windows.Media.DrawingVisual
  [Windows.Media.RenderOptions]::SetBitmapScalingMode($v, 'HighQuality')
  $c = $v.RenderOpen()
  & $Draw $c
  $c.Close()
  $v
}

$pic = Read-Picture $Logo
"logo $($pic.PixelWidth) x $($pic.PixelHeight)"
# The icon is the H alone: everything connected to its bright middle is kept, the dark tile, the hexagons and the glow go.
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic;
public static class Cut {
  public static int[] Run(byte[] p, int w, int h) {
    Func<int, int> max = n => Math.Max(p[n * 4], Math.Max(p[n * 4 + 1], p[n * 4 + 2]));
    int[] step = { 1, -1, w, -w, w + 1, w - 1, 1 - w, -1 - w }, from = new int[w * h];
    var todo = new Queue<int>(); int start = h / 2 * w + w / 2;
    int x0 = w, y0 = h, x1 = 0, y1 = 0;
    from[start] = start + 1; todo.Enqueue(start);
    while (todo.Count > 0) { int n = todo.Dequeue(); x0 = Math.Min(x0, n % w); x1 = Math.Max(x1, n % w); y0 = Math.Min(y0, n / w); y1 = Math.Max(y1, n / w);
      for (int d = 0; d < 4; d++) { int m = n + step[d]; if (from[m] == 0 && max(m) >= 215) { from[m] = m + 1; todo.Enqueue(m); } } }
    // The soft rim: two pixels, with the colour of the H next to it so nothing dark shines through.
    for (int ring = 0; ring < 2; ring++) { var add = new List<int[]>();
      for (int n = w + 1; n < w * h - w - 1; n++) if (from[n] == 0) foreach (int d in step) if (from[n + d] != 0) { add.Add(new[] { n, from[n + d] }); break; }
      foreach (var a in add) from[a[0]] = a[1]; }
    var src = (byte[])p.Clone();
    for (int n = 0; n < w * h; n++) { int f = from[n] - 1; if (f < 0) { p[n * 4] = p[n * 4 + 1] = p[n * 4 + 2] = p[n * 4 + 3] = 0; continue; }
      double v = Math.Max(0, Math.Min(1, (max(n) - 70) / 145.0));
      if (f != n) for (int c = 0; c < 3; c++) p[n * 4 + c] = src[f * 4 + c];
      p[n * 4 + 3] = (byte)Math.Round(255 * (f == n ? 1 : v)); }
    return new[] { x0 - 2, y0 - 2, x1 - x0 + 5, y1 - y0 + 5 };
  }
}
"@
$flat = New-Object Windows.Media.Imaging.FormatConvertedBitmap $pic, ([Windows.Media.PixelFormats]::Bgra32), $null, 0
$fw = $flat.PixelWidth; $fh = $flat.PixelHeight
$fp = New-Object byte[] ($fw * $fh * 4)
$flat.CopyPixels($fp, $fw * 4, 0)
$box = [Cut]::Run($fp, $fw, $fh)
"H at $($box -join ', ')"
$only = [Windows.Media.Imaging.BitmapSource]::Create($fw, $fh, 96, 96, [Windows.Media.PixelFormats]::Bgra32, $null, $fp, $fw * 4)
function Get-Tile([int]$Size) {
  $v = New-Drawing {
    param($c)
    $room = if ($Size -lt 40) { 0 } else { $Size * 0.02 }
    $f = ($Size - 2 * $room) / [Math]::Max($box[2], $box[3])
    $c.DrawImage($only, (New-Object Windows.Rect (($Size - $box[2] * $f) / 2 - $box[0] * $f), (($Size - $box[3] * $f) / 2 - $box[1] * $f), ($fw * $f), ($fh * $f)))
  }
  , (Get-Png $v $Size $Size)
}foreach ($s in 512, 192) { [IO.File]::WriteAllBytes("$Out\icon-$s.png", (Get-Tile $s)) }

# Windows icon with every common size.
$sizes = 256, 128, 96, 80, 72, 64, 60, 48, 40, 36, 32, 30, 24, 20, 16
$pngs = foreach ($s in $sizes) { , (Get-Tile $s) }
$m = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $m
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$at = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $b = [byte]($sizes[$i] % 256)
  $w.Write($b); $w.Write($b); $w.Write([byte]0); $w.Write([byte]0); $w.Write([uint16]1); $w.Write([uint16]32)
  $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$at)
  $at += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write([byte[]]$p) }
[IO.File]::WriteAllBytes("$Out\hive.ico", $m.ToArray())

$ban = Read-Picture $Banner
"banner $($ban.PixelWidth) x $($ban.PixelHeight)"

# The art is light on black, so black becomes transparency. Glow and edges keep their exact colours
# and sit straight on whatever theme is behind them.
Add-Type -TypeDefinition @"
using System;
public static class Lift {
  static double Smooth(double x) { x = Math.Max(0, Math.Min(1, x)); return x * x * (3 - 2 * x); }
  // p: Bgra32 pixels. mode 1 fades the picture out towards its edges, mode 2 keeps only the H mark and its glow.
  public static void Run(byte[] p, int w, int h, int mode, double k) {
    double[] hx = { 307, 465, 612, 770, 770, 612, 465, 307 }, hy = { 218, 135, 135, 218, 445, 532, 532, 445 };
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      int i = (y * w + x) * 4;
      double m = Math.Max(p[i], Math.Max(p[i + 1], p[i + 2]));
      double a = Math.Max(0, (m - 14) / 241.0);
      if (mode == 1) a *= Smooth(Math.Min(x, w - 1 - x) / (w * 0.17)) * Smooth(Math.Min(y, h - 1 - y) / (h * 0.17));
      else {
        double far = -1e9, X = x / k, Y = y / k;
        for (int e = 0; e < 8; e++) { int f = (e + 1) % 8; double ex = hx[f] - hx[e], ey = hy[f] - hy[e], n = Math.Sqrt(ex * ex + ey * ey); far = Math.Max(far, ((X - hx[e]) * ey - (Y - hy[e]) * ex) / n); }
        a *= 1 - Smooth((far - 8) / 48);
      }
      if (m > 0) for (int c = 0; c < 3; c++) p[i + c] = (byte)Math.Min(255, Math.Round(p[i + c] * 255.0 / m));
      p[i + 3] = (byte)Math.Round(255 * a);
    }
  }
}
"@
function Get-Lifted([int]$Mode) {
  $src = New-Object Windows.Media.Imaging.FormatConvertedBitmap $ban, ([Windows.Media.PixelFormats]::Bgra32), $null, 0
  $bw = $src.PixelWidth; $bh = $src.PixelHeight
  $px = New-Object byte[] ($bw * $bh * 4)
  $src.CopyPixels($px, $bw * 4, 0)
  [Lift]::Run($px, $bw, $bh, $Mode, $bw / 2000.0)
  [Windows.Media.Imaging.BitmapSource]::Create($bw, $bh, 96, 96, [Windows.Media.PixelFormats]::Bgra32, $null, $px, $bw * 4)
}
$soft = Get-Lifted 1
[IO.File]::WriteAllBytes("$Out\banner.png", (Get-Png (New-Drawing { param($c) $c.DrawImage($soft, (New-Object Windows.Rect 0, 0, 1800, 600)) }) 1800 600))
# The H on its own, for the sidebar.
$mark = Get-Lifted 2
$z = 256 / 540.0
[IO.File]::WriteAllBytes("$Out\mark.png", (Get-Png (New-Drawing { param($c) $c.DrawImage($mark, (New-Object Windows.Rect (-268.5 * $z), (-63.5 * $z), (2000 * $z), (667 * $z))) }) 256 256))
Get-ChildItem $Out | Select-Object Name, Length | Format-Table -HideTableHeaders
