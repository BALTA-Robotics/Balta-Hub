#!/usr/bin/env bash
# Balta Hub sunucusunu Linux'a kurar ya da günceller. Kullanım:  sudo bash server/kur.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo ile çalıştır: sudo bash server/kur.sh"; exit 1; }
command -v systemctl >/dev/null || { echo "Bu kurulum systemd kullanan bir Linux ister (Ubuntu, Debian, Mint, Fedora...)."; exit 1; }
case "$(uname -m)" in
  x86_64) NODE_ARCH=x64; CF_ARCH=amd64 ;;
  aarch64|arm64) NODE_ARCH=arm64; CF_ARCH=arm64 ;;
  *) echo "64 bit işlemci gerekiyor (bu bilgisayar: $(uname -m))."; exit 1 ;;
esac
SRC="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR=/opt/balta-hub
ENV_FILE=/etc/balta-hub.env

need=()
for tool in curl xz sha256sum; do command -v "$tool" >/dev/null || need+=("$tool"); done
if [ ${#need[@]} -gt 0 ]; then
  if command -v apt-get >/dev/null; then apt-get update && apt-get install -y curl xz-utils coreutils ca-certificates
  elif command -v dnf >/dev/null; then dnf install -y curl xz coreutils
  else echo "Önce şunları kur: ${need[*]}"; exit 1; fi
fi

mkdir -p "$HOME_DIR/bin"
if [ ! -x "$HOME_DIR/node/bin/node" ]; then
  echo "Node.js indiriliyor (nodejs.org)..."
  tmp="$(mktemp -d)"
  base=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  name="$(grep -o "node-v[0-9.]*-linux-$NODE_ARCH.tar.xz" "$tmp/SHASUMS256.txt" | head -1)"
  curl -fL "$base/$name" -o "$tmp/$name"
  (cd "$tmp" && grep " $name\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf "$HOME_DIR/node" && mkdir -p "$HOME_DIR/node"
  tar -xJf "$tmp/$name" -C "$HOME_DIR/node" --strip-components=1
  rm -rf "$tmp"
fi
if [ ! -x "$HOME_DIR/bin/cloudflared" ]; then
  echo "cloudflared indiriliyor (github.com/cloudflare)..."
  curl -fL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$CF_ARCH" -o "$HOME_DIR/bin/cloudflared"
  chmod 755 "$HOME_DIR/bin/cloudflared"
fi

rm -rf "$HOME_DIR/app" && mkdir -p "$HOME_DIR/app"
cp -r "$SRC/src" "$SRC/server" "$SRC/app" "$SRC/local.mjs" "$SRC/schema.sql" "$SRC/package.json" "$HOME_DIR/app/"
chmod -R a+rX "$HOME_DIR"

id balta >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/balta-hub --shell /usr/sbin/nologin balta
mkdir -p /var/lib/balta-hub && chown -R balta: /var/lib/balta-hub && chmod 700 /var/lib/balta-hub

if [ ! -f "$ENV_FILE" ]; then
  ask() { # ekranda görünmeden iki kez sorar
    local a b
    while true; do
      read -rsp "$1 (en az 8 karakter, harf/rakam): " a </dev/tty; echo >&2
      read -rsp "Bir daha yaz: " b </dev/tty; echo >&2
      [[ "$a" == "$b" && "$a" =~ ^[A-Za-z0-9._-]{8,64}$ ]] && { printf '%s' "$a"; return; }
      echo "Uyuşmadı ya da kurala uymadı, tekrar dene." >&2
    done
  }
  echo "Bu sunucuda yeni kayıtlar için iki kod belirle (Cloudflare'dekilerle aynı olabilir)."
  TEAM="$(ask 'Takım kodu')"
  ADMIN="$(ask 'Admin kodu')"
  [ "$TEAM" != "$ADMIN" ] || { echo "İki kod farklı olmalı."; exit 1; }
  KEY="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  (umask 077; printf 'TEAM_CODE=%s\nADMIN_CODE=%s\nBALTA_KEY=%s\n' "$TEAM" "$ADMIN" "$KEY" > "$ENV_FILE")
fi

cat > /etc/systemd/system/balta-hub.service <<UNIT
[Unit]
Description=Balta Hub sunucusu
After=network-online.target
Wants=network-online.target

[Service]
User=balta
EnvironmentFile=$ENV_FILE
Environment=BALTA_DATA=/var/lib/balta-hub CLOUDFLARED=$HOME_DIR/bin/cloudflared
ExecStart=$HOME_DIR/node/bin/node $HOME_DIR/app/server/server.mjs
Restart=always
RestartSec=10
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/balta-hub
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable balta-hub >/dev/null
systemctl restart balta-hub

KEY_LINE="$(grep '^BALTA_KEY=' "$ENV_FILE" | cut -d= -f2)"
CODE="$(printf '%s' "$KEY_LINE" | sha256sum | cut -c1-6)"
echo
echo "Kurulum tamam. Sunucu bilgisayar açılınca kendiliğinden başlar."
echo "Eşleştirme kodu: $CODE"
echo "Balta Hub uygulamasında: Öğrenciler > Sunucu ayarı. Bu kodu ve admin kodunu (Cloudflare'deki) yaz."
echo "Durumu görmek için:  journalctl -u balta-hub -f"
echo "Bilgisayarın uykuya geçmesini kapatmayı unutma."
