# Takim ve admin kodunu bu bilgisayarda rastgele uretir, Cloudflare'e yukler ve ekrana yazar.
# Tekrar calistirirsan kodlar yenilenir; kayitli uyeler etkilenmez.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$env:WRANGLER_SEND_METRICS = 'false'; $env:WRANGLER_HIDE_BANNER = 'true'
function New-Code {
  $letters = 'abcdefghjkmnpqrstuvwxyz23456789'
  $bytes = New-Object byte[] 12
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $letters[$_ % $letters.Length] })
}
$codes = [ordered]@{ TEAM_CODE = New-Code; ADMIN_CODE = New-Code }
foreach ($name in $codes.Keys) {
  $codes[$name] | npx --yes wrangler@4 secret put $name
  if ($LASTEXITCODE) { Write-Host "`n$name yuklenemedi. Komutu tekrar calistir." -ForegroundColor Red; exit 1 }
}
Write-Host "`nBu kodlari simdi bir yere kaydet:" -ForegroundColor Yellow
Write-Host "  Takim kodu (ogrenciler): $($codes.TEAM_CODE)"
Write-Host "  Admin kodu (mentorlar):  $($codes.ADMIN_CODE)"
