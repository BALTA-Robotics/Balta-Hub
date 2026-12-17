# BaltaHub.exe'yi derler. Ek program gerekmez: derleyici Windows'un içindedir.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$lib = Join-Path $PSScriptRoot 'lib'
$version = '1.0.4402.50'
if (-not (Test-Path "$lib\WebView2Loader.dll")) {
  New-Item -ItemType Directory -Force $lib | Out-Null
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile "$lib\webview2.zip" -UseBasicParsing
  Expand-Archive "$lib\webview2.zip" "$lib\tmp" -Force
  Copy-Item "$lib\tmp\lib\net462\Microsoft.Web.WebView2.Core.dll", "$lib\tmp\lib\net462\Microsoft.Web.WebView2.WinForms.dll", "$lib\tmp\runtimes\win-x64\native\WebView2Loader.dll" $lib
}
# simge: 192'lik PNG'yi .ico kabına koy
$png = [IO.File]::ReadAllBytes("$root\app\icon-192.png")
$ico = New-Object IO.MemoryStream; $w = New-Object IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1); $w.Write([byte]192); $w.Write([byte]192); $w.Write([uint16]0)
$w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png.Length); $w.Write([uint32]22); $w.Write($png)
[IO.File]::WriteAllBytes("$lib\app.ico", $ico.ToArray())
$list = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output', '/codepage:65001', "/out:$root\public\BaltaHub.exe", "/win32icon:$lib\app.ico", "/win32manifest:$PSScriptRoot\app.manifest",
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll', "/r:$lib\Microsoft.Web.WebView2.Core.dll", "/r:$lib\Microsoft.Web.WebView2.WinForms.dll")
foreach ($d in 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll') { $list += "/res:$lib\$d,lib/$d" }
foreach ($f in Get-ChildItem "$root\app" -File) { $list += "/res:$($f.FullName),app/$($f.Name)" }
New-Item -ItemType Directory -Force "$root\public" | Out-Null
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" $list "$PSScriptRoot\BaltaHub.cs"
if ($LASTEXITCODE) { throw 'Derleme başarısız' }
Get-Item "$root\public\BaltaHub.exe" | Select-Object Name, Length
