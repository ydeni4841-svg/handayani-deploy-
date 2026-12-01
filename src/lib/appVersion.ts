import { useEffect, useState } from 'react';

/**
 * Deteksi versi baru aplikasi (GET /api/public/app-version).
 *
 * Versi pertama yang terbaca = versi tampilan yang sedang berjalan di tab ini. Bila server kemudian
 * melaporkan versi lain (deploy baru / kode diubah di dev), banner meminta pengguna memuat ulang.
 * TIDAK memuat ulang otomatis: isian formulir & berkas yang dipilih tidak hilang tanpa sepengetahuan pengguna.
 */

const VERSION_URL = '/api/public/app-version';
export const APP_VERSION_CHECK_INTERVAL_MS = 60_000;

async function fetchVersion(): Promise<string | null> {
  try {
    const response = await fetch(VERSION_URL, { cache: 'no-store', headers: { 'X-Session-Activity': 'passive' } });
    if (!response.ok) return null;
    const data = (await response.json()) as { version?: unknown };
    return typeof data.version === 'string' && data.version ? data.version : null;
  } catch {
    return null; // offline / server restart: coba lagi di putaran berikutnya
  }
}

/** true bila server sudah memakai versi yang berbeda dari tampilan di tab ini. */
export function useNewAppVersionAvailable(intervalMs = APP_VERSION_CHECK_INTERVAL_MS): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let baseline: string | null = null;
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      const version = await fetchVersion();
      if (!version || stopped) return;
      if (baseline === null) baseline = version;
      else if (version !== baseline) setAvailable(true);
    };
    void check();
    const timer = window.setInterval(() => void check(), intervalMs);
    const onVisible = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [intervalMs]);

  return available;
}
