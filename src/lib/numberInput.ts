/**
 * Logika input angka yang bisa dikosongkan.
 *
 * Bug lama: `value={angka}` + `onChange={Number(e.target.value)}`. Saat "0" dihapus, `Number('')` = 0 sehingga
 * angka 0 langsung muncul lagi dan pengguna terpaksa memakai tombol panah. Solusinya: kotak input menyimpan
 * TEKS apa adanya (boleh kosong), sedangkan formulir menerima angkanya.
 */

/** Rapikan teks: buang nol di depan ("01" → "1", "007" → "7"), tetapi pertahankan "0", "0.5", dan teks kosong. */
export function normalizeNumberDraft(raw: string): string {
  const text = raw.trim();
  if (text === '' || text === '-') return text;
  const match = /^(-?)0+(?=\d)(.*)$/.exec(text);
  return match ? `${match[1]}${match[2]}` : text;
}

/** Angka dari teks. Teks kosong / tidak valid → 0 (nilai formulir), tampilan tetap kosong. */
export function parseNumberDraft(draft: string): number {
  if (draft.trim() === '') return 0;
  const value = Number(draft);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Teks yang ditampilkan untuk nilai dari luar (mis. formulir di-reset ke 0 setelah simpan).
 * Bila teks saat ini sudah mewakili nilai yang sama (mis. kosong = 0, "1." = 1), teks tidak diganti agar
 * pengguna tidak terganggu saat mengetik.
 */
export function syncNumberDraft(currentDraft: string, value: number, emptyWhenZero: boolean): string {
  if (parseNumberDraft(currentDraft) === value) return currentDraft;
  if (value === 0 && emptyWhenZero) return '';
  return String(value);
}
