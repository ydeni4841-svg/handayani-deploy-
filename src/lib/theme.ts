/**
 * Tema merek dinamis: warna utama & aksen dari Pengaturan Website (Admin) diterapkan ke SELURUH
 * website dan dashboard lewat CSS variables. Warna turunan dihitung otomatis supaya teks tetap
 * terbaca (kontras WCAG AA ≥ 4.5:1) walaupun Admin memilih warna yang terlalu terang.
 */

export const DEFAULT_BRAND = '#142C4E';
export const DEFAULT_ACCENT = '#C5A66A';

type Rgb = [number, number, number];

export function parseHex(value: string | undefined | null): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec((value || '').trim());
  if (!match) return null;
  const int = Number.parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`;
}

/** Campuran linear dua warna (t = 0 → a, t = 1 → b). */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** Menggelapkan warna sedikit demi sedikit sampai kontrasnya terhadap `against` memenuhi target. */
export function ensureContrast(color: Rgb, against: Rgb, target = 4.5): Rgb {
  let current = color;
  for (let step = 0; step < 40 && contrastRatio(current, against) < target; step += 1) {
    current = mix(current, BLACK, 0.06);
  }
  return current;
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255];
}

/** Menaikkan lightness HSL sampai kontras terhadap `against` tercapai (hue & saturasi dijaga). */
function liftUntil(hue: number, saturation: number, from: number, against: Rgb, target: number): Rgb {
  for (let l = from; l <= 0.97; l += 0.01) {
    const color = hslToRgb(hue, saturation, l);
    if (contrastRatio(color, against) >= target) return color;
  }
  return hslToRgb(hue, saturation, 0.97);
}

/** Kebalikan ensureContrast: mencerahkan warna sampai kontras terhadap latar gelap terpenuhi. */
export function ensureContrastLighter(color: Rgb, against: Rgb, target = 4.5): Rgb {
  let current = color;
  for (let step = 0; step < 40 && contrastRatio(current, against) < target; step += 1) {
    current = mix(current, WHITE, 0.06);
  }
  return current;
}

/** Permukaan mode malam (harus sama dengan --surface di :root.dark pada index.css). */
const DARK_SURFACE: Rgb = [0x11, 0x1a, 0x29];

export interface BrandTheme {
  brand: string;
  brandStrong: string;
  brandSoft: string;
  brandMuted: string;
  /** Warna brand untuk teks/ikon di atas permukaan (utilitas text-brand-fg). */
  brandText: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  onAccent: string;
}

export function computeBrandTheme(primaryHex?: string | null, accentHex?: string | null): BrandTheme {
  // Warna utama dipakai sebagai latar tombol/sidebar berteks putih → wajib kontras dengan putih.
  const brand = ensureContrast(parseHex(primaryHex) ?? parseHex(DEFAULT_BRAND)!, WHITE, 4.5);
  const accent = parseHex(accentHex) ?? parseHex(DEFAULT_ACCENT)!;
  return {
    brand: toHex(brand),
    brandStrong: toHex(mix(brand, BLACK, 0.38)),
    brandSoft: toHex(mix(brand, WHITE, 0.93)),
    brandMuted: toHex(mix(brand, WHITE, 0.55)),
    brandText: toHex(brand),
    // Aksen apa adanya untuk dekorasi; versi "strong" aman dipakai sebagai teks di atas putih.
    accent: toHex(accent),
    accentStrong: toHex(ensureContrast(accent, WHITE, 4.5)),
    accentSoft: toHex(mix(accent, WHITE, 0.86)),
    onAccent: contrastRatio(accent, BLACK) >= contrastRatio(accent, WHITE) ? '#0B1220' : '#FFFFFF',
  };
}

/**
 * Turunan mode malam dari warna merek yang sama:
 * - brand: dicerahkan agar terlihat di permukaan gelap, tetapi teks putih di atasnya tetap ≥ 4.5:1;
 * - brandText: versi terang untuk tautan/ikon (≥ 7:1 terhadap permukaan gelap);
 * - soft/accent-soft: tint gelap untuk latar badge dan sorotan.
 */
export function computeDarkBrandTheme(primaryHex?: string | null, accentHex?: string | null): BrandTheme {
  const base = ensureContrast(parseHex(primaryHex) ?? parseHex(DEFAULT_BRAND)!, WHITE, 4.5);
  // Naikkan kecerahan di ruang HSL (saturasi dijaga) supaya navy menjadi biru tegas, bukan abu-abu;
  // berhenti sebelum teks putih di atasnya turun di bawah 4.5:1.
  const [hue, saturation, lightness] = rgbToHsl(base);
  // Warna netral (abu-abu) tetap netral; warna berhue diberi saturasi minimum agar tidak kusam.
  const vividSaturation = saturation < 0.12 ? saturation : Math.min(1, Math.max(saturation, 0.45));
  let brand = base;
  for (let target = lightness; target <= 0.6; target += 0.01) {
    const next = hslToRgb(hue, vividSaturation, target);
    if (contrastRatio(next, WHITE) < 4.6) break;
    brand = next;
    if (contrastRatio(next, DARK_SURFACE) >= 2.8) break;
  }
  const accent = parseHex(accentHex) ?? parseHex(DEFAULT_ACCENT)!;
  const accentOnDark = ensureContrastLighter(accent, DARK_SURFACE, 4.5);
  return {
    brand: toHex(brand),
    brandStrong: toHex(mix(base, BLACK, 0.6)),
    brandSoft: toHex(mix(DARK_SURFACE, base, 0.35)),
    brandMuted: toHex(mix(DARK_SURFACE, brand, 0.6)),
    brandText: toHex(liftUntil(hue, vividSaturation, lightness, DARK_SURFACE, 7)),
    accent: toHex(accentOnDark),
    accentStrong: toHex(ensureContrastLighter(accent, DARK_SURFACE, 7)),
    accentSoft: toHex(hslToRgb(rgbToHsl(accent)[0], rgbToHsl(accent)[1] * 0.55, 0.15)),
    onAccent: contrastRatio(accentOnDark, BLACK) >= contrastRatio(accentOnDark, WHITE) ? '#0B1220' : '#FFFFFF',
  };
}

function themeDeclarations(theme: BrandTheme): string {
  return [
    `--brand:${theme.brand}`,
    `--brand-strong:${theme.brandStrong}`,
    `--brand-soft:${theme.brandSoft}`,
    `--brand-muted:${theme.brandMuted}`,
    `--brand-text:${theme.brandText}`,
    `--accent:${theme.accent}`,
    `--accent-strong:${theme.accentStrong}`,
    `--accent-soft:${theme.accentSoft}`,
    `--on-accent:${theme.onAccent}`,
  ].join(';');
}

const STYLE_ID = 'hck-brand-theme';

/**
 * Menulis tema siang & malam sebagai <style> (bukan inline style pada <html>, karena inline style akan
 * mengalahkan aturan :root.dark). Semua utilitas Tailwind (bg-brand, text-accent, …) otomatis ikut.
 */
export function applyBrandTheme(primaryHex?: string | null, accentHex?: string | null, doc: Document = document): BrandTheme {
  const light = computeBrandTheme(primaryHex, accentHex);
  const dark = computeDarkBrandTheme(primaryHex, accentHex);
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = `:root{${themeDeclarations(light)}}:root.dark{${themeDeclarations(dark)}}`;
  return light;
}
