# BaltaHub.apk'yı derler. Android Studio'nun SDK'sı ve Java yeterli.
# balta.keystore uygulamanın imzasıdır: kaybolursa kurulu uygulamalar güncellenemez. Yedekle, paylaşma.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$tools = (Get-ChildItem "$sdk\build-tools" | Sort-Object Name | Select-Object -Last 1).FullName
$jar = (Get-ChildItem "$sdk\platforms" | Sort-Object Name | Select-Object -Last 1).FullName + '\android.jar'
$b = "$PSScriptRoot\build"
function Invoke-Tool { $exe = $args[0]; $rest = @($args | Select-Object -Skip 1); & $exe @rest; if ($LASTEXITCODE) { throw "$exe hata verdi" } }
if (Test-Path $b) { Remove-Item $b -Recurse -Force }
New-Item -ItemType Directory -Force "$b\classes", "$root\public" | Out-Null
Copy-Item "$root\app\icon-512.png" "$PSScriptRoot\res\drawable\mark.png"
Invoke-Tool "$tools\aapt2.exe" compile --dir "$PSScriptRoot\res" -o "$b\res.zip"
Invoke-Tool "$tools\aapt2.exe" link -I $jar --manifest "$PSScriptRoot\AndroidManifest.xml" -A "$root\app" -o "$b\raw.apk" "$b\res.zip"
Invoke-Tool javac -encoding UTF-8 --release 11 -nowarn -classpath $jar -d "$b\classes" "$PSScriptRoot\src\org\baltarobotics\hub\MainActivity.java"
$classes = @(Get-ChildItem "$b\classes" -Recurse -Filter *.class | ForEach-Object FullName)
Invoke-Tool "$tools\d8.bat" --release --min-api 26 --lib $jar --output $b @classes
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open("$b\raw.apk", 'Update')
[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$b\classes.dex", 'classes.dex') | Out-Null
$zip.Dispose()
Invoke-Tool "$tools\zipalign.exe" -f 4 "$b\raw.apk" "$b\aligned.apk"
$key = "$PSScriptRoot\balta.keystore"; $pass = "$PSScriptRoot\balta.pass"
if (-not (Test-Path $key)) {
  [IO.File]::WriteAllText($pass, [Guid]::NewGuid().ToString('N'))
  $env:BALTA_PASS = [IO.File]::ReadAllText($pass)
  $ErrorActionPreference = 'Continue'
  keytool -genkeypair -keystore $key -storetype PKCS12 -alias balta -keyalg RSA -keysize 3072 -validity 10000 -storepass:env BALTA_PASS -dname 'CN=Balta Robotics 10213' 2>$null
  $ErrorActionPreference = 'Stop'
}
Invoke-Tool "$tools\apksigner.bat" sign --ks $key --ks-pass "file:$pass" --out "$root\public\BaltaHub.apk" "$b\aligned.apk"
Remove-Item "$root\public\BaltaHub.apk.idsig" -ErrorAction SilentlyContinue
Get-Item "$root\public\BaltaHub.apk" | Select-Object Name, Length
