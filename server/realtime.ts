import type { NextFunction, Request, Response, Router } from 'express';
import { hasActiveSession, requireAuth, type AuthedRequest } from './security.ts';
import { dbStore } from './store.ts';

/**
 * Pembaruan real-time tanpa refresh halaman.
 *
 * Setiap request yang MENGUBAH data (POST/PUT/PATCH/DELETE yang berhasil) menaikkan "versi data".
 * Browser yang login berlangganan GET /api/realtime/stream (Server-Sent Events) dan menerima event
 * `change`, lalu memuat ulang datanya sendiri lewat endpoint biasa — event TIDAK membawa isi data,
 * sehingga hak akses tetap ditegakkan oleh endpoint masing-masing.
 *
 * Multi-instance (PostgreSQL/Neon): versi juga disimpan di tabel hck_realtime_version; setiap instance
 * yang punya pelanggan mengecek versi itu berkala, jadi perubahan di instance lain ikut tersiar.
 * PGlite (satu proses): cukup sinyal di memori, tanpa query tambahan.
 */

const HEARTBEAT_MS = 25_000;
const POLL_MS = 1_500;
/** Banyak penulisan beruntun (mis. upload beberapa berkas) digabung menjadi satu sinyal. */
const COALESCE_MS = 150;

/** Request tulis yang tidak mengubah data yang ditampilkan (login, cek username, dst.). */
const IGNORED_PATHS = [
  /^\/auth\/(login|logout|firebase|forgot-password|reset-password|username-availability|change-password|mfa\/verify|mfa\/resend|verify-email\/resend)$/,
  /^\/realtime\//,
];

const clients = new Set<Response>();
/** Audit SEC-007: batas koneksi SSE agar satu akun / banjir koneksi tidak menghabiskan sumber daya server. */
export const MAX_STREAMS_PER_USER = 5;
export const MAX_STREAMS_TOTAL = 1000;
const streamsByUser = new Map<string, Set<Response>>();
const sessionChecks = new WeakMap<Response, () => boolean>();
let localVersion = Date.now();
let lastSeenSharedVersion: number | null = null;
let broadcastTimer: NodeJS.Timeout | null = null;
let pendingSharedBump = false;
let pollTimer: NodeJS.Timeout | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let polling = false;

const sharedDatabase = () => dbStore.driverName === 'neon-postgresql';

function writeEvent(res: Response, version: number) {
  try {
    res.write(`event: change\ndata: ${JSON.stringify({ version })}\n\n`);
  } catch {
    clients.delete(res);
  }
}

function broadcast() {
  localVersion += 1;
  for (const res of clients) writeEvent(res, localVersion);
}

function scheduleBroadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    broadcast();
    if (pendingSharedBump) {
      pendingSharedBump = false;
      void bumpSharedVersion();
    }
  }, COALESCE_MS);
  broadcastTimer.unref?.();
}

async function bumpSharedVersion() {
  try {
    const { rows } = await dbStore.withSql(({ db }) =>
      db.query<{ version: string }>(
        `INSERT INTO hck_realtime_version (id, version) VALUES (1, 1)
         ON CONFLICT (id) DO UPDATE SET version = hck_realtime_version.version + 1
         RETURNING version`
      )
    );
    // Instance ini sudah menyiarkan perubahannya sendiri: jangan siarkan ulang saat polling berikutnya.
    if (rows[0]) lastSeenSharedVersion = Number(rows[0].version);
  } catch (error) {
    console.warn('[Realtime] Gagal menyimpan versi data:', error instanceof Error ? error.message : error);
  }
}

/** Tandai bahwa data berubah. Aman dipanggil berkali-kali; sinyal digabung. */
export function markDataChanged(): void {
  if (sharedDatabase()) pendingSharedBump = true;
  scheduleBroadcast();
}

async function pollSharedVersion() {
  if (polling || !sharedDatabase() || clients.size === 0) return;
  polling = true;
  try {
    const { rows } = await dbStore.withSql(({ db }) =>
      db.query<{ version: string }>('SELECT version FROM hck_realtime_version WHERE id = 1')
    );
    const version = rows[0] ? Number(rows[0].version) : 0;
    if (lastSeenSharedVersion !== null && version !== lastSeenSharedVersion) broadcast();
    lastSeenSharedVersion = version;
  } catch {
    // Database sementara tidak terjangkau: coba lagi pada putaran berikutnya.
  } finally {
    polling = false;
  }
}

function startTimers() {
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      for (const res of clients) {
        // Sesi habis (idle/absolute timeout/logout) → tutup stream; sambung ulang browser akan ditolak 401.
        const sessionActive = sessionChecks.get(res);
        if (sessionActive && !sessionActive()) {
          clients.delete(res);
          try {
            res.end();
          } catch {
            // koneksi sudah tertutup
          }
          continue;
        }
        try {
          res.write(': ping\n\n');
        } catch {
          clients.delete(res);
        }
      }
    }, HEARTBEAT_MS);
    heartbeatTimer.unref?.();
  }
  if (!pollTimer && sharedDatabase()) {
    pollTimer = setInterval(() => void pollSharedVersion(), POLL_MS);
    pollTimer.unref?.();
  }
}

function stopTimersIfIdle() {
  if (clients.size > 0) return;
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (pollTimer) clearInterval(pollTimer);
  heartbeatTimer = null;
  pollTimer = null;
  lastSeenSharedVersion = null;
}

/** Middleware: setiap request tulis yang berhasil memicu sinyal perubahan. */
export function realtimeChangeTracker(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !IGNORED_PATHS.some((pattern) => pattern.test(req.path))) {
    res.on('finish', () => {
      if (res.statusCode < 400) markDataChanged();
    });
  }
  next();
}

/** Tutup semua stream (shutdown server): koneksi SSE yang terbuka tidak boleh menahan proses. */
export function closeRealtimeClients(): void {
  for (const res of clients) {
    try {
      res.end();
    } catch {
      // koneksi sudah tertutup
    }
  }
  clients.clear();
  streamsByUser.clear();
  stopTimersIfIdle();
}

/** Jumlah pelanggan aktif (diagnostik & test). */
export function realtimeClientCount(): number {
  return clients.size;
}

export function registerRealtimeRoutes(router: Router) {
  router.get('/realtime/stream', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.session!.userId;
    const own = streamsByUser.get(userId) ?? new Set<Response>();
    if (own.size >= MAX_STREAMS_PER_USER || clients.size >= MAX_STREAMS_TOTAL) {
      res.setHeader('Retry-After', '30');
      return res.status(429).json({ error: 'Terlalu banyak koneksi pembaruan real-time. Tutup tab yang tidak dipakai.' });
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Proxy (nginx dsb.) tidak boleh menahan event di buffer.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    req.socket.setTimeout?.(0);
    req.socket.setNoDelay?.(true);
    // retry = jeda sambung ulang otomatis EventSource bila koneksi putus.
    res.write(`retry: 3000\nevent: ready\ndata: ${JSON.stringify({ version: localVersion })}\n\n`);

    clients.add(res);
    // Koneksi ini tidak dihitung sebagai aktivitas (lihat isPassiveRequest); cukup cek sesi masih ada.
    sessionChecks.set(res, () => hasActiveSession(req));
    own.add(res);
    streamsByUser.set(userId, own);
    startTimers();
    if (sharedDatabase() && lastSeenSharedVersion === null) void pollSharedVersion();

    const cleanup = () => {
      clients.delete(res);
      own.delete(res);
      if (own.size === 0) streamsByUser.delete(userId);
      stopTimersIfIdle();
    };
    req.on('close', cleanup);
    res.on('error', cleanup);
  });
}
