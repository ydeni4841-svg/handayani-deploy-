#!/usr/bin/env bash
# =====================================================================================
# Setup SEKALI di VPS baru (Ubuntu 22.04/24.04), dijalankan sebagai root:
#   bash setup-server.sh domain-anda.com email-notifikasi@anda.com
# Memasang: swap, Node.js, Caddy (HTTPS otomatis), user "handayani", folder /opt/handayani,
# service systemd, perintah `handayani-deploy`, dan firewall (SSH/HTTP/HTTPS saja).
# Aman dijalankan ulang (idempoten); .env yang sudah ada TIDAK ditimpa.
# =====================================================================================
set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"
NODE_MAJOR="${NODE_MAJOR:-26}"
APP_USER=handayani
BASE=/opt/handayani
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() { echo "GAGAL: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }

[ "$(id -u)" -eq 0 ] || die "jalankan sebagai root (sudo -i)."
[ -n "$DOMAIN" ] && [ -n "$EMAIL" ] || die "pemakaian: bash setup-server.sh domain-anda.com email@anda.com"
[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]] || die "domain tidak valid: $DOMAIN"
[[ "$DOMAIN" != www.* ]] || die "isi domain utama tanpa www (www otomatis dialihkan)."
[[ "$EMAIL" =~ ^[^@[:space:]|]+@[^@[:space:]|]+\.[^@[:space:]|]+$ ]] || die "email tidak valid: $EMAIL"
for f in handayani.service Caddyfile deploy-release.sh production.env.example; do
  [ -f "$HERE/$f" ] || die "file $HERE/$f tidak ditemukan (ekstrak folder deploy/ dari arsip)."
done
# shellcheck disable=SC1091
. /etc/os-release
[ "${ID:-}" = ubuntu ] || echo "PERINGATAN: script diuji untuk Ubuntu; terdeteksi ${PRETTY_NAME:-?}."

step "1/8 Paket dasar & zona waktu WIB"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates gnupg ufw tar \
  debian-keyring debian-archive-keyring apt-transport-https
timedatectl set-timezone Asia/Jakarta || true

step "2/8 Swap 2 GB (bila belum ada) - npm ci, build, dan model wajah butuh RAM"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

step "3/8 Node.js ${NODE_MAJOR} (NodeSource)"
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)'; }
if ! node_ok; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
node_ok || die "Node $(node -v 2>/dev/null || echo '-') terlalu lama; butuh >= 22.18."
echo "Node $(node -v), npm $(npm -v)"

step "4/8 Caddy (repo resmi)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y caddy
fi

step "5/8 User & folder aplikasi di ${BASE}"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$BASE" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$BASE/releases" "$BASE/incoming" "$BASE/shared/public_uploads" "$BASE/shared/private_storage" "$BASE/shared/face-models"
if [ ! -f "$BASE/shared/.env" ]; then
  sed "s|DOMAIN_ANDA|${DOMAIN}|g" "$HERE/production.env.example" > "$BASE/shared/.env"
  echo "Template .env dibuat: $BASE/shared/.env (WAJIB diisi sebelum deploy)."
else
  echo ".env sudah ada, tidak ditimpa."
fi
chown -R "$APP_USER:$APP_USER" "$BASE"
chmod 750 "$BASE"
chmod 600 "$BASE/shared/.env"

step "6/8 Service systemd & perintah handayani-deploy"
install -m 755 "$HERE/deploy-release.sh" /usr/local/sbin/handayani-deploy
install -m 644 "$HERE/handayani.service" /etc/systemd/system/handayani.service
systemctl daemon-reload
systemctl enable handayani   # dijalankan pertama kali oleh handayani-deploy

step "7/8 Caddy untuk ${DOMAIN}"
mkdir -p /var/log/caddy
chown caddy:caddy /var/log/caddy
CADDY_SRC="$HERE/Caddyfile"
if ! getent hosts "www.${DOMAIN}" >/dev/null; then
  echo "www.${DOMAIN} belum punya record DNS -> blok pengalihan www dilewati."
  CADDY_SRC="$(mktemp)"
  sed '/^www\.DOMAIN_ANDA {/,/^}/d' "$HERE/Caddyfile" > "$CADDY_SRC"
fi
getent hosts "$DOMAIN" >/dev/null || echo "PERINGATAN: ${DOMAIN} belum resolve ke IP mana pun. Sertifikat HTTPS baru terbit setelah DNS A mengarah ke VPS ini."
sed -e "s|DOMAIN_ANDA|${DOMAIN}|g" -e "s|EMAIL_ANDA|${EMAIL}|g" "$CADDY_SRC" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable caddy
systemctl reload caddy 2>/dev/null || systemctl restart caddy

step "8/8 Firewall: hanya SSH, HTTP, HTTPS (port 3000 tertutup dari luar)"
SSH_PORT="$(ss -tlnpH 2>/dev/null | awk '/"sshd"/ {n=split($4,a,":"); print a[n]; exit}')"
ufw allow "${SSH_PORT:-22}/tcp"
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
ufw status

cat <<EOF

=====================================================================
 Setup selesai. Langkah berikutnya:
 1. Isi rahasia:   nano ${BASE}/shared/.env
 2. (Opsional) salin gambar website lama ke ${BASE}/shared/public_uploads/
 3. Deploy:        handayani-deploy /path/ke/handayani-XXXX.tar.gz
 Panduan lengkap: deploy/README.md
=====================================================================
EOF
