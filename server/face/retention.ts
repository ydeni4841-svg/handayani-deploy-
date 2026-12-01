import { storageAdapter } from '../storage.ts';
import { lockKey, runSqlWrite } from '../routes/sql-runner.ts';
import { getAttendanceClock } from '../attendance.ts';

/**
 * Retensi foto absensi (permintaan pemilik): setiap tanggal 1 pukul 00:01 WIB, foto absen masuk/pulang
 * BULAN SEBELUMNYA dihapus (berkas + referensi). Catatan absensi (jam, status, skor, lokasi) tetap disimpan.
 * Log percobaan verifikasi wajah bulan sebelumnya ikut dihapus.
 *
 * Idempoten & tahan restart: batasnya selalu "awal bulan berjalan" (sejak tgl 1 00:01), jadi server yang mati
 * saat 00:01 tetap membersihkan ketika menyala lagi. Pemanggilan bersamaan dari beberapa instance aman (advisory lock).
 */

/** Tanggal (YYYY-MM-DD, WIB) — foto dengan attendance_date < tanggal ini dihapus. */
export function photoRetentionCutoff(now = new Date()): string {
  const clock = getAttendanceClock(now);
  const [year, month, day] = clock.date.split('-').map(Number);
  // Tanggal 1 pukul 00:00 WIB: belum waktunya membersihkan bulan lalu.
  if (day === 1 && clock.minuteOfDay < 1) {
    const prev = new Date(Date.UTC(year, month - 2, 1));
    return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-01`;
  }
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

export interface PurgeResult {
  cutoff: string;
  photosDeleted: number;
  recordsUpdated: number;
  attemptsDeleted: number;
}

export async function purgeAttendancePhotos(now = new Date()): Promise<PurgeResult> {
  const cutoff = photoRetentionCutoff(now);
  const purgedAt = now.toISOString();
  return runSqlWrite(async (tx) => {
    await lockKey(tx, 'attendance-photo-retention');
    const { rows } = await tx.query<{ id: string; check_in_verification: Record<string, unknown> | null; check_out_verification: Record<string, unknown> | null }>(
      `SELECT id, check_in_verification, check_out_verification FROM hck_employee_attendance
       WHERE attendance_date < $1 AND (check_in_verification ? 'photoStorageKey' OR check_out_verification ? 'photoStorageKey')
       FOR UPDATE`,
      [cutoff]
    );
    let photosDeleted = 0;
    for (const row of rows) {
      const strip = async (value: Record<string, unknown> | null) => {
        if (!value || typeof value.photoStorageKey !== 'string') return value;
        try {
          await storageAdapter.deletePrivateFile(value.photoStorageKey);
          photosDeleted += 1;
        } catch (error) {
          // Berkas gagal dihapus → referensi tetap disimpan agar dicoba lagi pada putaran berikutnya.
          console.error('[AttendanceRetention] gagal menghapus foto', error instanceof Error ? error.message : error);
          return value;
        }
        const { photoStorageKey: _removed, ...rest } = value;
        return { ...rest, photoPurgedAt: purgedAt };
      };
      const checkIn = await strip(row.check_in_verification);
      const checkOut = await strip(row.check_out_verification);
      await tx.query(
        'UPDATE hck_employee_attendance SET check_in_verification = $2::jsonb, check_out_verification = $3::jsonb WHERE id = $1',
        [row.id, checkIn ? JSON.stringify(checkIn) : null, checkOut ? JSON.stringify(checkOut) : null]
      );
    }
    const attempts = await tx.query('DELETE FROM hck_face_verifications WHERE attendance_date < $1 RETURNING id', [cutoff]);
    return { cutoff, photosDeleted, recordsUpdated: rows.length, attemptsDeleted: attempts.rows.length };
  });
}

let timer: NodeJS.Timeout | null = null;

/** Jadwal: cek tiap menit (murah: query berindeks kosong bila tidak ada yang perlu dihapus). */
export function startAttendanceRetentionJob(): void {
  if (timer) return;
  const run = () => {
    purgeAttendancePhotos()
      .then((result) => {
        if (result.photosDeleted || result.attemptsDeleted) {
          console.log(`[AttendanceRetention] foto sebelum ${result.cutoff} dihapus: ${result.photosDeleted} foto, ${result.attemptsDeleted} log verifikasi.`);
        }
      })
      .catch((error) => console.error('[AttendanceRetention]', error instanceof Error ? error.message : error));
  };
  run();
  timer = setInterval(run, 60_000);
  timer.unref();
}

export function stopAttendanceRetentionJob(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
