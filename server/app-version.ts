import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Router } from 'express';

/**
 * Versi aplikasi yang sedang dilayani server. Browser membandingkannya dengan versi saat halaman dimuat;
 * bila berbeda, muncul banner "Versi baru tersedia – Muat ulang" (tab lama tidak lagi memakai tampilan usang
 * yang tidak cocok dengan server, mis. server sudah mengirim kode verifikasi tetapi tampilan lama belum punya kolomnya).
 *
 * - Production: hash dist/index.html (berubah setiap build karena memuat nama aset ber-hash).
 * - Dev (Vite melayani source langsung, HMR mati): id proses server + waktu ubah terakhir file di src/.
 *
 * Kontrak: GET /api/public/app-version → 200 { version: string }, Cache-Control: no-store.
 */

const BOOT_ID = crypto.randomBytes(6).toString('hex');
const CACHE_MS = 2_000;
let cached: { value: string; at: number } | null = null;

function latestMtimeMs(dir: string): number {
  let latest = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) latest = Math.max(latest, latestMtimeMs(full));
    else if (entry.isFile()) {
      try {
        latest = Math.max(latest, fs.statSync(full).mtimeMs);
      } catch {
        // file terhapus di tengah pemindaian
      }
    }
  }
  return latest;
}

export function computeAppVersion(options: { production: boolean; root: string }): string {
  if (options.production) {
    try {
      const html = fs.readFileSync(path.join(options.root, 'dist', 'index.html'));
      return crypto.createHash('sha256').update(html).digest('hex').slice(0, 16);
    } catch {
      return `boot-${BOOT_ID}`;
    }
  }
  return `dev-${BOOT_ID}-${Math.floor(latestMtimeMs(path.join(options.root, 'src')))}`;
}

let testOverride: string | null = null;

/** TEST (node --test / E2E): paksa versi tertentu untuk mensimulasikan deploy baru. */
export function setAppVersionForTests(version: string | null): void {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error('setAppVersionForTests() hanya boleh dipakai di test.');
  testOverride = version;
}

export function getAppVersion(now = Date.now()): string {
  if (testOverride) return testOverride;
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const value = computeAppVersion({ production: process.env.NODE_ENV === 'production', root: process.cwd() });
  cached = { value, at: now };
  return value;
}

export function registerAppVersionRoute(router: Router): void {
  router.get('/public/app-version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ version: getAppVersion() });
  });
}
