/**
 * Kebijakan password baru (audit SEC-006): berlaku saat daftar, pembuatan akun oleh Admin/Pegawai,
 * ganti password, dan reset password. Password lama yang lebih pendek tetap bisa dipakai login.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_POLICY_HINT = `Minimal ${PASSWORD_MIN_LENGTH} karakter, berisi huruf dan angka. Hindari password umum.`;

/** Password yang sangat umum / mudah ditebak (dibandingkan tanpa huruf besar-kecil). */
const COMMON_PASSWORDS = new Set([
  'password1', 'password12', 'password123', 'password1234', 'passw0rd123', 'p@ssw0rd123', 'qwerty123', 'qwerty1234',
  'qwertyuiop1', 'abc1234567', 'abcd123456', 'abcdef1234', 'a123456789', '1234567890a', '123456789a', '1q2w3e4r5t',
  '1qaz2wsx3edc', 'iloveyou123', 'admin12345', 'admin123456', 'administrator1', 'welcome123', 'letmein123',
  'bismillah123', 'indonesia123', 'sayang12345', 'rahasia123', 'katasandi123', 'pegawai123', 'konsumen123',
  'handayani123', 'handayani2026', 'perumahan123', 'qwerty12345', 'asdfghjkl1', 'zxcvbnm123',
]);

/** Pesan galat kebijakan, atau null bila password memenuhi. */
export function passwordPolicyError(password: string): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `Password minimal ${PASSWORD_MIN_LENGTH} karakter.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) return `Password maksimal ${PASSWORD_MAX_LENGTH} karakter.`;
  if (!password.trim()) return 'Password tidak boleh hanya berisi spasi.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password harus berisi huruf dan angka.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'Password terlalu umum dan mudah ditebak. Gunakan kombinasi lain.';
  if (/^(.)\1+$/.test(password.replace(/\d/g, '')) && /^(\d)\1+$/.test(password.replace(/\D/g, ''))) {
    return 'Password terlalu mudah ditebak (karakter berulang).';
  }
  return null;
}
