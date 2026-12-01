#!/usr/bin/env bash
# =====================================================================================
# Deploy rilis baru (dipasang sebagai /usr/local/sbin/handayani-deploy oleh setup-server.sh):
#   handayani-deploy /opt/handayani/incoming/handayani-YYYYMMDD-HHMM.tar.gz
#   handayani-deploy --rollback        # kembali ke rilis sebelumnya
# Alur: cek arsip -> ekstrak ke releases/<waktu> -> npm ci -> build -> buang devDependencies
#       -> ganti symlink current (atomik) -> restart -> health check -> gagal? rollback otomatis.
# Catatan: restart mengeluarkan semua pengguna (sesi login disimpan di memori server).
# =====================================================================================
set -euo pipefail

APP_USER=handayani
BASE=/opt/handayani
KEEP="${KEEP_RELEASES:-5}"
HEALTH_URL="http://127.0.0.1:3000/api/public/app-version"
FACE_MODELS=(face_detection_yunet_2023mar.onnx face_recognition_sface_2021dec.onnx minifasnet_v2.onnx)

die() { echo "GAGAL: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }
# Jalankan sebagai user aplikasi dengan environment bersih (NODE_ENV tidak diwarisi agar devDependencies
# ikut terpasang untuk build; CUDA onnxruntime tidak diunduh karena VPS tanpa GPU).
as_app() {
  runuser -u "$APP_USER" -- env -i \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    HOME="$BASE" LANG=C.UTF-8 TZ=Asia/Jakarta ONNXRUNTIME_NODE_INSTALL=skip \
    "$@"
}
switch_to() {
  ln -sfn "$1" "$BASE/current.tmp"
  mv -Tf "$BASE/current.tmp" "$BASE/current"
}
healthy() {
  for _ in $(seq 1 45); do
    curl -fsS --max-time 3 "$HEALTH_URL" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}
env_value() { { grep -E "^$1=" "$BASE/shared/.env" || true; } | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^["'\'']//' -e 's/["'\'']$//'; }

[ "$(id -u)" -eq 0 ] || die "jalankan sebagai root."

# ---------- Rollback manual ----------
if [ "${1:-}" = "--rollback" ]; then
  CURRENT="$(readlink -f "$BASE/current" 2>/dev/null || true)"
  # Nama folder = waktu rilis, jadi urutan nama = urutan rilis; ambil yang tepat SEBELUM rilis aktif.
  PREV="$(ls -1d "$BASE"/releases/*/ 2>/dev/null | sed 's:/$::' | sort | awk -v cur="$CURRENT" '$0 == cur { print prev; exit } { prev = $0 }' || true)"
  [ -n "$PREV" ] || die "tidak ada rilis sebelum $CURRENT."
  switch_to "$PREV"
  systemctl restart handayani
  healthy || die "rilis $PREV juga tidak sehat; cek: journalctl -u handayani -n 80"
  echo "Rollback berhasil ke $PREV"
  exit 0
fi

BUNDLE="${1:-}"
[ -f "$BUNDLE" ] || die "pemakaian: handayani-deploy /path/handayani-XXXX.tar.gz   |   handayani-deploy --rollback"

step "1/7 Cek konfigurasi ${BASE}/shared/.env"
[ -s "$BASE/shared/.env" ] || die "$BASE/shared/.env belum ada/kosong."
[ -n "$(env_value DATABASE_URL)" ] || die "DATABASE_URL kosong (production wajib Neon/PostgreSQL)."
[ "$(env_value SESSION_SECRET | wc -c)" -gt 32 ] || die "SESSION_SECRET minimal 32 karakter."
[ -n "$(env_value FACE_DATA_KEY)" ] || echo "PERINGATAN: FACE_DATA_KEY kosong -> fitur absensi wajah menolak (503)."
[[ "$(env_value APP_URL)" == https://* ]] || echo "PERINGATAN: APP_URL bukan https://"
[ "$(env_value TRUST_PROXY_HOPS)" = "1" ] || echo "PERINGATAN: TRUST_PROXY_HOPS bukan 1 (di balik Caddy harus 1)."
case "$(env_value ATTENDANCE_TEST_MODE)" in true|1|yes) echo "PERINGATAN: ATTENDANCE_TEST_MODE aktif (absen dibuka 24 jam)!";; esac

step "2/7 Cek isi arsip"
LISTING="$(tar -tzf "$BUNDLE")" || die "arsip rusak/tidak bisa dibaca."
FORBIDDEN="$(printf '%s\n' "$LISTING" | grep -E '(^|/)\.env($|\.)|^(\./)?(data|private_storage|public_uploads|node_modules|dist)/|\.(key|pem)$' || true)"
[ -z "$FORBIDDEN" ] || die "arsip memuat file terlarang:
$FORBIDDEN"

REL="$BASE/releases/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$REL"
tar -xzf "$BUNDLE" -C "$REL" --no-same-owner --no-same-permissions
for f in package.json package-lock.json server.ts server/start-production.ts index.html firebase-applet-config.json scripts/download-face-models.mjs; do
  [ -e "$REL/$f" ] || { rm -rf "$REL"; die "arsip tidak lengkap: $f"; }
done
# Rahasia & data persisten tinggal di shared/, rilis hanya menautkannya.
ln -sfn "$BASE/shared/.env" "$REL/.env"
mkdir -p "$REL/server/face"
rm -rf "$REL/server/face/models"
ln -sfn "$BASE/shared/face-models" "$REL/server/face/models"
chown -R "$APP_USER:$APP_USER" "$REL"
cd "$REL"

step "3/7 npm ci (sesuai package-lock.json) + unduh model wajah"
as_app npm ci --no-audit --no-fund || { rm -rf "$REL"; die "npm ci gagal."; }
for m in "${FACE_MODELS[@]}"; do
  [ -s "$BASE/shared/face-models/$m" ] || echo "PERINGATAN: model wajah $m belum ada; ulangi: cd $REL && runuser -u $APP_USER -- npm run face:models"
done

step "4/7 Build frontend"
as_app npm run build || { rm -rf "$REL"; die "build gagal."; }
[ -s "$REL/dist/index.html" ] || { rm -rf "$REL"; die "dist/index.html tidak terbentuk."; }

step "5/7 Buang devDependencies (tidak dipakai saat berjalan)"
# --legacy-peer-deps: konflik peer lama esbuild/vite membuat prune gagal ERESOLVE tanpa flag ini.
as_app npm prune --omit=dev --legacy-peer-deps --no-audit --no-fund \
  || echo "PERINGATAN: prune gagal; lanjut dengan devDependencies terpasang (aplikasi tetap jalan)."

step "6/7 Aktifkan rilis & restart"
PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"
switch_to "$REL"
systemctl restart handayani

if ! healthy; then
  echo "Rilis baru TIDAK sehat. Log terakhir:"
  journalctl -u handayani -n 60 --no-pager || true
  # Pindahkan rilis gagal keluar dari releases/ agar tidak terpilih saat rollback berikutnya.
  mkdir -p "$BASE/failed"
  mv "$REL" "$BASE/failed/"
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    switch_to "$PREV"
    systemctl restart handayani
    echo "Dikembalikan otomatis ke rilis sebelumnya: $PREV"
  else
    systemctl stop handayani || true
  fi
  die "deploy dibatalkan; rilis gagal disimpan di $BASE/failed/$(basename "$REL") untuk diperiksa."
fi

step "7/7 Bersih-bersih (simpan ${KEEP} rilis & arsip terakhir)"
ls -1d "$BASE"/releases/*/ | sort -r | tail -n +"$((KEEP + 1))" | xargs -r rm -rf
ls -1d "$BASE"/failed/*/ 2>/dev/null | sort -r | tail -n +3 | xargs -r rm -rf
ls -1t "$BASE"/incoming/*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f

APP_URL="$(env_value APP_URL)"
PUBLIC_STATUS="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "${APP_URL%/}/api/public/app-version" || true)"
echo
echo "Deploy BERHASIL: $REL"
echo "Lokal  : $(curl -fsS --max-time 3 "$HEALTH_URL")"
echo "Publik : ${APP_URL} -> HTTP ${PUBLIC_STATUS:-?} (200 = HTTPS & Caddy OK)"
echo "Log    : journalctl -u handayani -f"
