# Deploy ke VPS (Ubuntu + Caddy + systemd)

Target: **VPS Singapura** (satu region dengan database Neon `ap-southeast-1`), Ubuntu 24.04,
**2 vCPU / 2 GB RAM**. Contoh: AWS Lightsail Singapore, DigitalOcean SGP1, Vultr Singapore.

```
Browser ──HTTPS──> Caddy :443 ──> Node 127.0.0.1:3000 ──> Neon (Singapura)
                   (sertifikat otomatis)        └─────> Cloudinary (berkas)
```

Struktur di server:

```
/opt/handayani/
├── current -> releases/20261201-093000     # rilis aktif (symlink)
├── releases/                               # 5 rilis terakhir (untuk rollback)
├── incoming/                               # arsip .tar.gz yang di-upload
├── failed/                                 # rilis yang gagal health check
└── shared/                                 # TIDAK pernah ditimpa saat deploy
    ├── .env                                # rahasia (chmod 600)
    ├── face-models/                        # model wajah (diunduh sekali)
    ├── public_uploads/                     # gambar website lama (lokal)
    └── private_storage/                    # fallback berkas privat
```

## 0. Persiapan (sekali)

1. **Sewa VPS** Ubuntu 24.04 di Singapura. Catat IP-nya.
2. **Firewall di panel penyedia** (mis. Lightsail → Networking): buka port **22, 80, 443**.
3. **Domain**: di pengelola DNS, buat record `A` `domain-anda.com` → IP VPS
   (dan `A` `www` → IP VPS bila ingin www). Bila memakai Cloudflare, set **DNS only** (awan abu-abu).
4. **Firebase Console** → Authentication → Settings → **Authorized domains** → tambahkan `domain-anda.com`
   (tanpa ini login Google gagal).

## 1. Buat arsip di Windows

```powershell
npm test                 # pastikan semua lulus
npm run deploy:bundle    # → ..\handayani-deploy\handayani-YYYYMMDD-HHMM.tar.gz
```

Arsip otomatis **hanya** berisi file yang boleh di-upload dan diperiksa: tidak ada `.env`, `data/`,
`node_modules/`, `dist/`, kunci, atau berkas pengguna. Ukurannya ±5 MB.

## 2. Setup server (sekali)

```powershell
scp ..\handayani-deploy\handayani-XXXX.tar.gz root@IP_VPS:/root/
ssh root@IP_VPS
```

Di server:

```bash
mkdir -p /root/hck && tar -xzf /root/handayani-XXXX.tar.gz -C /root/hck deploy
bash /root/hck/deploy/setup-server.sh domain-anda.com email-anda@contoh.com
```

Script memasang Node.js, Caddy, swap 2 GB, user `handayani`, firewall (SSH/HTTP/HTTPS saja),
service `handayani`, dan perintah `handayani-deploy`.

> SSH di port selain 22? Pastikan port itu diizinkan (`ufw allow PORT/tcp`) **sebelum** keluar dari sesi.

## 3. Isi rahasia (sekali)

```bash
nano /opt/handayani/shared/.env
```

Salin nilai dari `.env` lokal Anda, **kecuali**:

| Variabel | Nilai production |
|---|---|
| `APP_URL` | `https://domain-anda.com` |
| `SESSION_SECRET` | **buat baru**: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `FACE_DATA_KEY` | **sama persis** dengan yang dipakai saat pegawai mendaftar wajah |
| `TRUST_PROXY_HOPS` | `1` |
| `ATTENDANCE_TEST_MODE` | kosong |
| `PRIVATE_STORAGE_DIR` / `PUBLIC_UPLOADS_DIR` | biarkan sesuai template (`/opt/handayani/shared/...`) |

Opsional, gambar website lama (dari Windows):

```powershell
scp -r public_uploads\website-images root@IP_VPS:/opt/handayani/shared/public_uploads/
ssh root@IP_VPS chown -R handayani:handayani /opt/handayani/shared/public_uploads
```

## 4. Deploy pertama

```bash
handayani-deploy /root/handayani-XXXX.tar.gz
```

Urutannya: cek `.env` & isi arsip → ekstrak → `npm ci` (+ unduh model wajah) → build → buang
devDependencies → aktifkan → restart → health check. **Gagal? Otomatis kembali ke rilis sebelumnya.**

Lalu cek:
- `https://domain-anda.com` terbuka dengan gembok HTTPS.
- Login Admin (kode MFA email masuk), login Google.
- Menu **Absensi & Wajah**: status model "siap"; uji absen dari HP (kamera & GPS butuh HTTPS).

## 5. Rilis berikutnya

```powershell
npm test
npm run deploy:bundle
scp ..\handayani-deploy\handayani-XXXX.tar.gz root@IP_VPS:/opt/handayani/incoming/
ssh root@IP_VPS handayani-deploy /opt/handayani/incoming/handayani-XXXX.tar.gz
```

⚠️ Setiap deploy/restart **mengeluarkan semua pengguna** (sesi login disimpan di memori server).
Lakukan di luar jam kerja.

## Operasional

| Kebutuhan | Perintah |
|---|---|
| Lihat log langsung | `journalctl -u handayani -f` |
| Status / restart | `systemctl status handayani` · `systemctl restart handayani` |
| Kembali ke rilis sebelumnya | `handayani-deploy --rollback` |
| Ubah `.env` | `nano /opt/handayani/shared/.env` lalu `systemctl restart handayani` (ubah `NEXT_PUBLIC_WHATSAPP_NUMBER` → deploy ulang) |
| Log akses Caddy | `tail -f /var/log/caddy/handayani-access.log` |
| Update OS | `apt update && apt upgrade` (bulanan), lalu reboot bila diminta |

**Backup:** database → fitur backup/branch Neon (+ *Backup Lengkap* JSON dari menu Laporan, simpan
terenkripsi). Server → cukup `/opt/handayani/shared/` (terutama `.env`; simpan juga
`FACE_DATA_KEY` di password manager). Kode bisa dibuat ulang dari arsip.

## Masalah umum

| Gejala | Penyebab & solusi |
|---|---|
| Browser: *502 Bad Gateway* | Aplikasi mati → `journalctl -u handayani -n 80` |
| Sertifikat HTTPS tidak terbit | DNS belum mengarah ke VPS, port 80/443 tertutup di panel penyedia, atau Cloudflare "Proxied" → `journalctl -u caddy -n 50` |
| Login Google gagal | Domain belum ada di Firebase *Authorized domains* |
| Fitur wajah 503 | `FACE_DATA_KEY` kosong/salah, atau model belum terunduh → `ls /opt/handayani/shared/face-models` |
| Syarat IP kantor selalu gagal | `TRUST_PROXY_HOPS` bukan `1`, atau Cloudflare "Proxied" |
| Email tidak terkirim | `SMTP_*` salah; Gmail wajib App Password |
| `npm ci` lambat/gagal | Server butuh internet ke registry npm, GitHub, Hugging Face, dan Google Storage (model wajah) |
