/**
 * Aktivitas sesi di sisi browser.
 *
 * - Token/Session ID TIDAK pernah dipegang JavaScript: hanya ada di cookie HttpOnly yang dikirim browser
 *   otomatis (same-origin). Tidak ada token di localStorage/sessionStorage.
 * - Idle timeout (90 menit) dihitung server dari request. Agar polling/refresh otomatis tidak membuat sesi
 *   "hidup selamanya", request /api yang terjadi tanpa interaksi pengguna dalam 60 detik terakhir diberi
 *   header `X-Session-Activity: passive` → server tidak menghitungnya sebagai aktivitas.
 * - Respons 401 dengan header `X-Session-Expired` memicu event `hck:session-expired` agar aplikasi
 *   kembali ke halaman login.
 */

export const SESSION_EXPIRED_EVENT = 'hck:session-expired';
const ACTIVE_WINDOW_MS = 60_000;

let lastInteractionAt = Date.now(); // memuat/membuka halaman = aktivitas pengguna
let installed = false;

function markInteraction() {
  lastInteractionAt = Date.now();
}

export function isUserRecentlyActive(now = Date.now()): boolean {
  return now - lastInteractionAt < ACTIVE_WINDOW_MS;
}

function isSameOriginApi(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

export function installSessionActivityTracking(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;

  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
    window.addEventListener(type, markInteraction, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') markInteraction();
  });

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isSameOriginApi(url)) return originalFetch(input, init);

    let nextInit = init;
    if (!isUserRecentlyActive()) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set('X-Session-Activity', 'passive');
      nextInit = { ...init, headers };
    }
    const response = await originalFetch(input, nextInit);
    if (response.status === 401 && response.headers.get('X-Session-Expired') === '1') {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
    }
    return response;
  };
}
