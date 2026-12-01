import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './server/routes.ts';
import { closeRealtimeClients } from './server/realtime.ts';
import { storageAdapter } from './server/storage.ts';
import { dbStore } from './server/store.ts';
import { isAttendanceTestMode } from './server/attendance.ts';
import { startAttendanceRetentionJob, stopAttendanceRetentionJob } from './server/face/retention.ts';
import { devDepsRevalidate, disableViteClientConnection } from './server/dev-cache.ts';
import { VITE_FS_DENY, createDevFileGuard, createSecurityHeaders, productionCsp, sizedJsonBodyParser } from './server/http-hardening.ts';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

async function startServer() {
  const app = express();
  // Platform hosting (Render, Railway, Cloud Run, …) memberi port lewat env PORT; default 3000.
  const PORT = Number.parseInt(process.env.PORT || '', 10) || 3000;
  // Di VPS di balik Caddy/Nginx: HOST=127.0.0.1 agar port app tidak bisa diakses langsung dari internet
  // (akses langsung melewati HTTPS dan bisa memalsukan X-Forwarded-For). Default 0.0.0.0 (dev dari HP).
  const HOST = process.env.HOST?.trim() || '0.0.0.0';
  const production = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  await dbStore.init();
  if (isAttendanceTestMode()) {
    console.warn('[absensi] ⚠️  MODE UJI AKTIF (ATTENDANCE_TEST_MODE): absen dibuka 24 jam setiap hari. Matikan sebelum dipakai sungguhan.');
  }
  // Foto absensi bulan lalu dihapus otomatis tiap tanggal 1 pukul 00:01 WIB (dicek tiap menit, tahan restart).
  startAttendanceRetentionJob();

  // Audit SEC-008: header keamanan (CSP penuh di production; di dev cukup anti-iframe karena Vite memakai script inline).
  app.disable('x-powered-by');
  app.use(createSecurityHeaders({
    production,
    csp: production ? productionCsp(path.join(distDir, 'index.html'), firebaseConfig.authDomain) : undefined,
  }));

  // Audit SEC-007: tanpa sesi valid body dibatasi 100 KB (upload publik lamaran 5 MB); login: 16 MB
  // (berkas 10 MB menjadi ±13,4 MB setelah base64). Body besar ditolak SEBELUM diparse.
  app.use(sizedJsonBodyParser);

  // Mount API routes
  app.use('/api', createApiRouter());

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      return next(error);
    }
    // Kiriman melebihi batas express.json (mis. beberapa foto HP sekaligus): pesan jelas, bukan "kesalahan internal".
    if ((error as { type?: string }).type === 'entity.too.large') {
      return res.status(413).json({ error: 'Ukuran berkas terlalu besar. Kirim berkas yang lebih kecil (maksimal 10 MB per berkas).' });
    }
    if (error instanceof SyntaxError) {
      return res.status(400).json({ error: 'Format JSON pada permintaan tidak valid.' });
    }
    console.error('[ServerError]', error instanceof Error ? error.message : error);
    return res.status(500).json({ error: 'Terjadi kesalahan internal pada server.' });
  });

  if (!production) {
    // Audit SEC-002: dev server bisa dibuka dari HP (0.0.0.0), jadi file internal (data/db.json, source server,
    // private_storage, …) diblokir sebelum sampai ke Vite. Lapisan kedua: server.fs.deny Vite di bawah.
    app.use(createDevFileGuard(process.cwd()));
    app.use(devDepsRevalidate);
    // HMR MATI secara default (apa pun cara server dijalankan: `npm run dev`, `-- --host`, `dev:hp`).
    // Bila koneksi HMR putus (kamera/galeri dibuka di HP, layar mati, tab di latar belakang), klien Vite
    // me-reload halaman otomatis → isian formulir & berkas yang baru dipilih hilang tanpa pesan galat.
    // Hot-reload hanya aktif bila diminta: `npm run dev:hmr` (flag --hmr) atau HMR=on. Perubahan kode
    // tetap terbaca dengan refresh halaman.
    const noHmr = !(process.argv.includes('--hmr') || process.env.HMR === 'on');
    const vite = await createViteServer({
      // Vite 8: server WebSocket diatur `server.ws`; `hmr: false` saja tetap membuka port 24678.
      server: { middlewareMode: true, fs: { strict: true, deny: VITE_FS_DENY }, ...(noHmr ? { hmr: false, ws: false as const } : {}) },
      appType: 'spa',
    });
    console.log(noHmr
      ? '[dev] HMR nonaktif (aman untuk HP): refresh halaman untuk melihat perubahan kode. Pakai `npm run dev:hmr` untuk hot-reload.'
      : '[dev] HMR aktif — JANGAN dipakai untuk uji dari HP (halaman reload otomatis saat galeri/kamera dibuka).');
    if (noHmr) {
      // Klien Vite tanpa sambungan WebSocket (lihat disableViteClientConnection): console bersih dari error
      // "ws://…:24678 failed". Bila pola Vite berubah, klien asli disajikan oleh Vite seperti biasa.
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          const patched = result ? disableViteClientConnection(result.code) : null;
          if (!patched) return next();
          res.setHeader('Cache-Control', 'no-cache');
          return res.type('application/javascript').send(patched);
        } catch {
          return next();
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(
      `Server PT Handayani Citra Khatulistiwa berjalan di http://${HOST}:${PORT} [DB: ${dbStore.driverName}, Storage: ${storageAdapter.driverName}]`
    );
  });

  const shutdown = async () => {
    stopAttendanceRetentionJob();
    closeRealtimeClients();
    await dbStore.flush();
    server.close(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer();
