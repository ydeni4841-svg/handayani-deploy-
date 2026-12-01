/**
 * Aturan NIK & nomor HP — dipakai bersama oleh server (sumber kebenaran, lewat zod) dan formulir UI.
 *
 * NIK      : tepat 16 angka.
 * Nomor HP : hanya angka, diawali 62 (awalan 0 otomatis diubah menjadi 62), total 12–14 angka.
 */

export const NIK_LENGTH = 16;
export const PHONE_MIN_LENGTH = 12;
export const PHONE_MAX_LENGTH = 14;

export const NIK_ERROR = 'NIK harus terdiri dari 16 angka.';
export const PHONE_INVALID_ERROR = 'Nomor HP tidak valid. Nomor harus diawali 62 atau 0.';
export const PHONE_LENGTH_ERROR = `Nomor HP harus terdiri dari ${PHONE_MIN_LENGTH}–${PHONE_MAX_LENGTH} angka (diawali 62).`;
export const PHONE_DIGITS_ERROR = 'Nomor HP hanya boleh berisi angka.';

/** Penyaring ketikan NIK: buang selain angka, batasi 16 digit. */
export function sanitizeNikInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, NIK_LENGTH);
}

export function nikError(value: string): string | null {
  return /^\d{16}$/.test(value) ? null : NIK_ERROR;
}

/**
 * Penyaring ketikan nomor HP: buang selain angka, ubah awalan 0 → 62, batasi 14 digit.
 * Awalan lain dibiarkan apa adanya agar pengguna melihat peringatan "tidak valid".
 */
export function sanitizePhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits.slice(0, PHONE_MAX_LENGTH);
}

/** Awalan salah sudah terlihat sejak digit pertama/kedua (bukan 0/62). Dipakai untuk peringatan langsung saat mengetik. */
export function hasInvalidPhonePrefix(value: string): boolean {
  if (!value) return false;
  if (value.length === 1) return value !== '6' && value !== '0';
  return !value.startsWith('62');
}

/** Pesan galat untuk nomor yang sudah dinormalisasi (hanya angka). */
export function phoneError(value: string): string | null {
  if (!/^\d+$/.test(value)) return PHONE_DIGITS_ERROR;
  if (!value.startsWith('62')) return PHONE_INVALID_ERROR;
  if (value.length < PHONE_MIN_LENGTH || value.length > PHONE_MAX_LENGTH) return PHONE_LENGTH_ERROR;
  return null;
}

/**
 * Normalisasi sisi server: toleransi pemisah umum (spasi, strip, titik, kurung, "+" di depan),
 * huruf tetap ditolak. Awalan 0 → 62.
 */
export function normalizePhoneStrict(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const compact = raw.trim().replace(/[\s().-]/g, '').replace(/^\+/, '');
  if (!/^\d+$/.test(compact)) return { ok: false, error: compact ? PHONE_DIGITS_ERROR : PHONE_LENGTH_ERROR };
  const value = compact.startsWith('0') ? `62${compact.slice(1)}` : compact;
  const error = phoneError(value);
  return error ? { ok: false, error } : { ok: true, value };
}
