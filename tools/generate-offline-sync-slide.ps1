Add-Type -AssemblyName System.Drawing

$out = Join-Path (Split-Path -Parent $PSScriptRoot) 'docs\offline-sync-slide.png'
$bmp = [System.Drawing.Bitmap]::new(1400, 940)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

function Brush([string]$hex) { [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($hex)) }
function Pen([string]$hex, [float]$width = 4) { [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml($hex), $width) }
function Font([float]$size, [bool]$bold = $false) {
  $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
  [System.Drawing.Font]::new('Arial', $size, $style, [System.Drawing.GraphicsUnit]::Pixel)
}
function RoundRect([int]$x, [int]$y, [int]$w, [int]$h, [int]$r) {
  $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}
function Text([string]$value, [System.Drawing.Font]$font, [string]$hex, [float]$x, [float]$y, [float]$w, [float]$h, [string]$align = 'Center') {
  $format = [System.Drawing.StringFormat]::new()
  $format.Alignment = [System.Drawing.StringAlignment]::$align
  $format.LineAlignment = [System.Drawing.StringAlignment]::Center
  $format.Trimming = [System.Drawing.StringTrimming]::EllipsisCharacter
  $g.DrawString($value, $font, (Brush $hex), [System.Drawing.RectangleF]::new($x, $y, $w, $h), $format)
}
function Arrow([int]$x1, [int]$y1, [int]$x2, [int]$y2, [string]$hex) {
  $pen = Pen $hex 8
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::ArrowAnchor
  $g.DrawLine($pen, $x1, $y1, $x2, $y2)
}

$g.Clear([System.Drawing.Color]::FromArgb(245,247,246))
$green = '#148148'; $dark = '#15233A'; $mint = '#E4F4EA'; $border = '#B8D7C2'; $muted = '#687588'; $line = '#2FA969'; $amber = '#F8E7A5'

# soft connecting lane
$g.FillRectangle((Brush '#EAF5EE'), 95, 400, 1210, 150)

# Phone capture node
$phone = RoundRect 90 195 300 530 34
$g.FillPath((Brush '#FFFFFF'), $phone); $g.DrawPath((Pen $border 4), $phone)
$g.FillPath((Brush $dark), (RoundRect 90 195 300 105 34)); $g.FillRectangle((Brush $dark), 90, 245, 300, 55)
Text 'FIELD WORKER' (Font 22 $true) '#FFFFFF' 112 220 255 48

# phone icon
$g.FillPath((Brush $mint), (RoundRect 183 332 112 168 18)); $g.DrawPath((Pen $green 5), (RoundRect 183 332 112 168 18))
$g.FillEllipse((Brush $green), 223, 350, 32, 32)
$g.DrawLine((Pen $green 5), 206, 437, 272, 437)
Text 'Capture' (Font 29 $true) $dark 114 525 252 43
Text 'Record, GPS and photos' (Font 20 $false) $muted 106 575 268 34
Text 'on the phone' (Font 20 $false) $muted 106 607 268 34
Text 'Signal unavailable?' (Font 19 $true) $green 106 664 268 30

# SQLite node
$db = RoundRect 535 260 335 400 34
$g.FillPath((Brush '#FFFFFF'), $db); $g.DrawPath((Pen $border 4), $db)
$g.FillPath((Brush $green), (RoundRect 535 260 335 100 34)); $g.FillRectangle((Brush $green), 535, 310, 335, 50)
Text 'SQLITE OUTBOX' (Font 23 $true) '#FFFFFF' 560 285 285 45
# cylinder
$g.FillEllipse((Brush $mint), 635, 393, 135, 42); $g.FillRectangle((Brush $mint), 635, 414, 135, 83); $g.FillEllipse((Brush '#CDECD8'), 635, 476, 135, 42)
$g.DrawEllipse((Pen $green 5), 635, 393, 135, 42); $g.DrawLine((Pen $green 5), 635, 414, 635, 497); $g.DrawLine((Pen $green 5), 770, 414, 770, 497); $g.DrawEllipse((Pen $green 5), 635, 476, 135, 42)
Text 'draft' (Font 19 $true) $dark 570 548 90 32 'Near'
Text 'unfinished work stays local' (Font 18 $false) $muted 570 579 260 28 'Near'
Text 'pending' (Font 19 $true) $dark 570 603 100 32 'Near'
Text 'ready when connection returns' (Font 16 $false) $muted 570 632 260 24 'Near'

# Supabase node
$cloud = RoundRect 1015 195 300 530 34
$g.FillPath((Brush '#FFFFFF'), $cloud); $g.DrawPath((Pen $border 4), $cloud)
$g.FillPath((Brush $dark), (RoundRect 1015 195 300 105 34)); $g.FillRectangle((Brush $dark), 1015, 245, 300, 55)
Text 'SHARED BACKEND' (Font 22 $true) '#FFFFFF' 1035 220 260 48
# cloud icon
$g.FillEllipse((Brush $mint), 1082, 366, 90, 75); $g.FillEllipse((Brush $mint), 1142, 337, 98, 103); $g.FillEllipse((Brush $mint), 1211, 371, 72, 70); $g.FillRectangle((Brush $mint), 1084, 405, 197, 48)
$g.DrawArc((Pen $green 5), 1082, 366, 90, 75, 120, 210); $g.DrawArc((Pen $green 5), 1142, 337, 98, 103, 190, 220); $g.DrawArc((Pen $green 5), 1211, 371, 72, 70, 270, 170); $g.DrawLine((Pen $green 5), 1107, 453, 1252, 453)
Text 'Supabase' (Font 29 $true) $dark 1036 525 258 43
Text 'Photos upload first' (Font 20 $false) $muted 1035 575 260 32
Text 'Then the record is saved' (Font 20 $false) $muted 1035 607 260 32
Text 'Ready for supervisor review' (Font 17 $true) $green 1035 642 260 52

# arrows + labels
Arrow 406 465 507 465 $line
Arrow 886 465 987 465 $line
Text 'Save locally' (Font 19 $true) $green 400 398 115 34
Text 'Reconnect & sync' (Font 19 $true) $green 872 398 135 34

# retry loop below
$retry = Pen '#B88916' 4; $retry.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash; $retry.EndCap = [System.Drawing.Drawing2D.LineCap]::ArrowAnchor
$g.DrawArc($retry, 555, 716, 290, 118, 0, 180)
Text 'If an upload fails, it remains queued and retries automatically' (Font 18 $false) '#86630E' 455 817 500 35

$g.Dispose(); $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
