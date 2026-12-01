/**
 * Pemulihan dari "modul usang": tab browser memuat campuran file lama dan baru, misalnya setelah
 * Vite mengoptimasi ulang dependensi (dev) atau setelah deploy baru mengganti nama chunk (produksi).
 * Gejalanya antara lain React ganda (`Cannot read properties of null (reading 'useContext')`,
 * "Invalid hook call") atau gagal memuat modul dinamis. Muat ulang penuh memulihkannya.
 */

const STALE_MODULE_PATTERNS: RegExp[] = [
  /reading '(useContext|useState|useRef|useEffect|useMemo|useCallback|useReducer|useId)'/i,
  /Invalid hook call/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Outdated Optimize Dep/i,
];

/**
 * Crash khas saat ekstensi/penerjemah browser (mis. Microsoft Translator di Edge) mengubah DOM milik React.
 * Muat ulang tidak menolong selama terjemahan otomatis masih aktif, jadi pengguna diberi petunjuk khusus.
 */
const DOM_TAMPERING_PATTERNS: RegExp[] = [
  /Failed to execute '(removeChild|insertBefore|appendChild)' on 'Node'/i,
  /The node (to be removed|before which the new node is to be inserted) is not a child of this node/i,
];

export function isDomTamperingError(message: string | undefined | null): boolean {
  if (!message) return false;
  return DOM_TAMPERING_PATTERNS.some((pattern) => pattern.test(message));
}

export const STALE_RELOAD_KEY = 'hck.staleModuleReloadAt';
/** Jeda minimum antar-muat-ulang otomatis agar tidak terjadi loop bila penyebabnya bukan modul usang. */
export const STALE_RELOAD_COOLDOWN_MS = 30_000;

export function isStaleModuleError(message: string | undefined | null): boolean {
  if (!message) return false;
  return STALE_MODULE_PATTERNS.some((pattern) => pattern.test(message));
}

/** Boleh muat ulang otomatis bila belum pernah, atau muat ulang terakhir sudah lewat masa jeda. */
export function shouldAutoReload(now: number, lastReloadAt: number | null): boolean {
  return lastReloadAt === null || !Number.isFinite(lastReloadAt) || now - lastReloadAt > STALE_RELOAD_COOLDOWN_MS;
}

/**
 * Muat ulang sekali bila aman. Mengembalikan true bila muat ulang dijalankan.
 * sessionStorage bisa tidak tersedia (mode privat): tanpa penanda, muat ulang otomatis tidak dilakukan
 * agar tidak berisiko loop — pengguna tetap bisa menekan tombol "Muat Ulang Halaman".
 */
export function reloadOnceForStaleModules(): boolean {
  try {
    const raw = window.sessionStorage.getItem(STALE_RELOAD_KEY);
    const last = raw === null ? null : Number(raw);
    if (!shouldAutoReload(Date.now(), last)) return false;
    window.sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
