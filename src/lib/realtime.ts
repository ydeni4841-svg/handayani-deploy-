import { useEffect, useRef } from 'react';

/**
 * Pembaruan real-time: satu koneksi Server-Sent Events per tab (GET /api/realtime/stream) dipakai
 * bersama oleh semua panel. Server hanya mengirim sinyal "data berubah"; setiap panel lalu memuat ulang
 * datanya sendiri secara diam-diam (tanpa skeleton dan tanpa menimpa formulir yang sedang diisi).
 *
 * - Banyak sinyal beruntun digabung (debounce) menjadi satu muat ulang.
 * - Tab tersembunyi tidak memuat ulang; saat terlihat lagi, data dimuat ulang bila ada yang terlewat.
 * - Koneksi putus (sinyal HP hilang, server restart) → sambung ulang otomatis, lalu muat ulang sekali
 *   agar perubahan selama terputus tidak terlewat.
 */

type Listener = () => void;

const STREAM_URL = '/api/realtime/stream';
const DEBOUNCE_MS = 300;
const MAX_RETRY_MS = 30_000;

const listeners = new Set<Listener>();
let source: EventSource | null = null;
let debounceTimer: number | null = null;
let retryTimer: number | null = null;
let retryDelay = 3_000;
let missedWhileHidden = false;
let hasConnectedBefore = false;
let lifecycleBound = false;

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function notifyNow() {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // satu panel gagal tidak boleh menghentikan panel lain
    }
  }
}

function scheduleNotify() {
  if (isHidden()) {
    missedWhileHidden = true;
    return;
  }
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    notifyNow();
  }, DEBOUNCE_MS);
}

function closeSource() {
  source?.close();
  source = null;
  if (retryTimer !== null) window.clearTimeout(retryTimer);
  retryTimer = null;
}

function connect() {
  if (source || listeners.size === 0 || typeof EventSource === 'undefined') return;
  const stream = new EventSource(STREAM_URL, { withCredentials: true });
  source = stream;

  stream.addEventListener('ready', () => {
    retryDelay = 3_000;
    // Sambung ulang setelah terputus: perubahan selama terputus mungkin terlewat.
    if (hasConnectedBefore) scheduleNotify();
    hasConnectedBefore = true;
  });
  stream.addEventListener('change', () => scheduleNotify());
  stream.addEventListener('error', () => {
    // CONNECTING = browser menyambung ulang sendiri. CLOSED = ditolak (mis. sesi habis/401) → coba lagi
    // dengan jeda yang makin panjang selama masih ada panel yang berlangganan.
    if (stream.readyState !== EventSource.CLOSED) return;
    if (source === stream) source = null;
    if (listeners.size === 0 || retryTimer !== null) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      connect();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
  });
}

function bindLifecycle() {
  if (lifecycleBound || typeof document === 'undefined') return;
  lifecycleBound = true;
  document.addEventListener('visibilitychange', () => {
    if (isHidden() || listeners.size === 0) return;
    if (!source) {
      // HP sering memutus koneksi di latar belakang: sambung lagi segera saat aplikasi dibuka kembali.
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      retryTimer = null;
      retryDelay = 3_000;
      connect();
    }
    if (missedWhileHidden) {
      missedWhileHidden = false;
      scheduleNotify();
    }
  });
  // Halaman dipulihkan dari back-forward cache: data di layar bisa sudah usang.
  window.addEventListener('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted && listeners.size > 0) {
      closeSource();
      connect();
      scheduleNotify();
    }
  });
}

/** Berlangganan sinyal perubahan; mengembalikan fungsi untuk berhenti. */
export function subscribeDataChanges(listener: Listener): () => void {
  listeners.add(listener);
  bindLifecycle();
  connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      closeSource();
      hasConnectedBefore = false;
      missedWhileHidden = false;
    }
  };
}

/**
 * Panggil `refresh` setiap kali data di server berubah. `refresh` harus memuat ulang secara diam-diam.
 * Muat ulang tidak pernah tumpang tindih: sinyal yang datang saat masih memuat menjadwalkan satu putaran lagi.
 */
export function useRealtimeRefresh(refresh: () => Promise<unknown> | void, enabled = true): void {
  const latest = useRef(refresh);
  latest.current = refresh;

  useEffect(() => {
    if (!enabled) return;
    let running = false;
    let again = false;
    let active = true;
    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          await latest.current();
        } while (again && active);
      } catch {
        // kegagalan muat ulang latar belakang diabaikan; data lama tetap tampil
      } finally {
        running = false;
      }
    };
    const unsubscribe = subscribeDataChanges(() => void run());
    return () => {
      active = false;
      unsubscribe();
    };
  }, [enabled]);
}
