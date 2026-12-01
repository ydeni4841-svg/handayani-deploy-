import type { ApplicationStage } from '../../src/shared/types.ts';

/** Helper yang dipakai routes.ts dan modul route SQL (dipisah agar tidak terjadi import melingkar). */

export const UNIT_STATUSES = ['TERSEDIA', 'DIPESAN', 'TERJUAL'] as const;

/** Tahap akhir yang tidak lagi "memegang" unit rumah. */
export const UNIT_RELEASING_STAGES: readonly ApplicationStage[] = ['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'DIBATALKAN'];

export function parseOptionalNumber(value: unknown, min: number, max: number): number | undefined | null {
  if (value === undefined) return undefined;
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export function isValidSchedule(value: string): boolean {
  const timestamp = Date.parse(value);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)
    && Number.isFinite(timestamp)
    && timestamp > Date.now();
}

/** Slug aman untuk URL publik: huruf kecil, angka, tanda hubung di tengah (tanpa "../", "//", ":", "?", "#"). */
export const SAFE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Ubah teks bebas menjadi slug aman; `fallback` dipakai bila hasilnya kosong. */
export function toSafeSlug(text: string, fallback: string, maxLength = 80): string {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, maxLength).replace(/^-+|-+$/g, '');
  return slug || fallback;
}

export function slugifyHouseType(name: string, houseTypes: Array<{ id: string; slug: string }>, ownId?: string): string {
  const base = toSafeSlug(name, 'tipe-rumah');
  let slug = base;
  let counter = 2;
  while (houseTypes.some((entry) => entry.slug === slug && entry.id !== ownId)) {
    slug = `${base}-${counter++}`;
  }
  return slug;
}

export function isUploadedPublicImageUrl(value: string): boolean {
  if (/^\/api\/public\/media\/website-images\/\d+_[a-f0-9]{16}\.(jpg|png)$/i.test(value)) {
    return true;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'res.cloudinary.com' &&
      url.pathname.includes('/hck_public/website-images/')
    );
  } catch {
    return false;
  }
}

/**
 * Gambar website (logo, hero, foto konten) hanya boleh: kosong, hasil unggahan, atau aset bawaan aplikasi.
 * Mencegah URL eksternal (pelacak IP pengunjung) dan skema berbahaya (javascript:, data:).
 */
export function isSafeWebsiteImageReference(value: string): boolean {
  return value === ''
    || isUploadedPublicImageUrl(value)
    || /^\/src\/assets\/images\/[A-Za-z0-9_-]+\.(jpe?g|png|webp)$/.test(value);
}

/** Domain resmi per kolom media sosial pengaturan website. */
export const SOCIAL_URL_HOSTS = {
  instagramUrl: ['instagram.com'],
  facebookUrl: ['facebook.com', 'fb.com'],
  linkedinUrl: ['linkedin.com'],
} as const;

/** Kosong, atau https:// ke domain resmi (termasuk subdomain seperti www.) tanpa kredensial di URL. */
export function isAllowedSocialUrl(value: string, hosts: readonly string[]): boolean {
  if (value === '') return true;
  if (value.length > 300) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:'
      && !url.username && !url.password
      && hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

/** Alamat email biasa untuk tautan mailto: (tanpa ?, &, spasi, atau baris baru yang bisa menyisipkan bcc/subject). */
export const PLAIN_EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
