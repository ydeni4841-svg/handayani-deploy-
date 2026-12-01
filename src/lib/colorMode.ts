/**
 * Mode tampilan siang/malam.
 * - Pilihan disimpan per browser (localStorage `hck.colorMode`); tanpa pilihan → ikut pengaturan perangkat.
 * - Kelas `dark` dipasang pada <html>; token warna di index.css & src/lib/theme.ts mengikuti.
 * - Skrip kecil di index.html menerapkan mode yang sama SEBELUM React dimuat agar tidak ada kilatan putih.
 *   Bila kunci/nilai di sini diubah, ubah juga skrip tersebut.
 */
import { useEffect, useState } from 'react';

export type ColorMode = 'light' | 'dark' | 'system';
export type ResolvedColorMode = 'light' | 'dark';

export const COLOR_MODE_STORAGE_KEY = 'hck.colorMode';
const MODES: ColorMode[] = ['light', 'dark', 'system'];
const CHANGE_EVENT = 'hck:color-mode-change';

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function readColorMode(): ColorMode {
  try {
    const stored = window.localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    return MODES.includes(stored as ColorMode) ? (stored as ColorMode) : 'system';
  } catch {
    // Mode privat / penyimpanan diblokir: tetap berfungsi, hanya tidak diingat.
    return 'system';
  }
}

export function resolveColorMode(mode: ColorMode): ResolvedColorMode {
  if (mode === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return mode;
}

/** Memasang kelas pada <html>. `animate` memberi transisi warna singkat saat pengguna mengganti mode. */
export function applyColorMode(mode: ColorMode, animate = false): ResolvedColorMode {
  const resolved = resolveColorMode(mode);
  const root = document.documentElement;
  const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (animate && !reduceMotion) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), 260);
  }
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0B111C' : '#F6F7F9');
  return resolved;
}

export function setColorMode(mode: ColorMode): void {
  try {
    if (mode === 'system') window.localStorage.removeItem(COLOR_MODE_STORAGE_KEY);
    else window.localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
  } catch {
    // Abaikan: mode tetap diterapkan untuk sesi ini.
  }
  applyColorMode(mode, true);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: mode }));
}

/**
 * Dipanggil sekali saat aplikasi mulai: menerapkan mode tersimpan, mengikuti perubahan pengaturan
 * perangkat (bila mode = sistem), dan menyelaraskan tab lain yang terbuka.
 */
export function initColorMode(): () => void {
  applyColorMode(readColorMode());
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const onSystemChange = () => {
    if (readColorMode() === 'system') applyColorMode('system', true);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== COLOR_MODE_STORAGE_KEY) return;
    const mode = readColorMode();
    applyColorMode(mode, true);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: mode }));
  };
  media?.addEventListener('change', onSystemChange);
  window.addEventListener('storage', onStorage);
  return () => {
    media?.removeEventListener('change', onSystemChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Hook untuk komponen pengganti mode. */
export function useColorMode(): { mode: ColorMode; resolved: ResolvedColorMode; setMode: (mode: ColorMode) => void } {
  const [mode, setModeState] = useState<ColorMode>(() => (typeof window === 'undefined' ? 'system' : readColorMode()));
  const [resolved, setResolved] = useState<ResolvedColorMode>(() => (typeof window === 'undefined' ? 'light' : resolveColorMode(readColorMode())));
  useEffect(() => {
    const sync = () => {
      const current = readColorMode();
      setModeState(current);
      setResolved(resolveColorMode(current));
    };
    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    window.addEventListener(CHANGE_EVENT, sync);
    media?.addEventListener('change', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      media?.removeEventListener('change', sync);
    };
  }, []);
  return { mode, resolved, setMode: setColorMode };
}
