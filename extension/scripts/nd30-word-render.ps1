# Let REAL Microsoft Word open every .docx in a folder and render PAGE 1 to a PNG (Windows + Word only).
#   powershell -File scripts\nd30-word-render.ps1 -Dir <folder-with-docx> [-Dpi 130]
#
# How: Word exports the page as EMF (Pages(1).EnhMetaFileBits) and System.Drawing redraws it as PNG.
# If Word reports "unreadable content", Documents.Open throws -> the file is broken. That is a stronger check than any
# hand-written XML validator, because it is the real consumer of the file.
#
# NOTE: keep this file ASCII-only. Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI and mangles non-ASCII text.
param(
  [Parameter(Mandatory = $true)][string]$Dir,
  [int]$Dpi = 130
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$Dir = (Resolve-Path $Dir).Path
$wasRunning = [bool](Get-Process WINWORD -ErrorAction SilentlyContinue)
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
$failed = 0
try {
  foreach ($f in Get-ChildItem $Dir -Filter *.docx | Sort-Object Name) {
    $doc = $null
    try {
      $doc = $word.Documents.Open($f.FullName, $false, $true)   # ConfirmConversions=false, ReadOnly=true
      $doc.ActiveWindow.View.Type = 3                            # wdPrintView
      $pages = $doc.ActiveWindow.ActivePane.Pages
      $n = $pages.Count
      $bits = $pages.Item(1).EnhMetaFileBits
      $emf = Join-Path $Dir ($f.BaseName + '.emf')
      [System.IO.File]::WriteAllBytes($emf, [byte[]]$bits)
      $w = [int](8.2677 * $Dpi); $h = [int](11.6929 * $Dpi)      # A4
      $mf = New-Object System.Drawing.Imaging.Metafile($emf)
      $bmp = New-Object System.Drawing.Bitmap($w, $h)
      $bmp.SetResolution($Dpi, $Dpi)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.Clear([System.Drawing.Color]::White)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
      $g.DrawImage($mf, 0, 0, $w, $h)
      $png = Join-Path $Dir ($f.BaseName + '.png')
      $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose(); $mf.Dispose()
      Remove-Item $emf -Force
      '{0}: Word opened it, {1} page(s) -> {2}' -f $f.Name, $n, (Split-Path $png -Leaf)
    } catch {
      $failed++
      '{0}: WORD COULD NOT OPEN/RENDER -> {1}' -f $f.Name, $_.Exception.Message
    } finally {
      if ($doc) { $doc.Close($false) | Out-Null }
    }
  }
} finally {
  if (-not $wasRunning) { $word.Quit() | Out-Null }
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
if ($failed -gt 0) { exit 1 }
