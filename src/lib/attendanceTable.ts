import type { AttendanceStatus, AttendanceVerification, EmployeeAttendance } from '../shared/types';

/**
 * Tabel absensi bulanan (menu Admin → Pegawai → detail): satu baris per hari, terbaru di atas.
 * Hari kerja tanpa catatan = "Tidak masuk"; Sabtu/Minggu/libur nasional tanpa catatan = "Libur".
 */

export type AttendanceRowStatus = AttendanceStatus | 'TIDAK_MASUK' | 'LIBUR';

export const ROW_STATUS_LABELS: Record<AttendanceRowStatus, string> = {
  HADIR: 'Hadir',
  TERLAMBAT: 'Terlambat',
  IZIN: 'Izin',
  SAKIT: 'Sakit',
  DITOLAK: 'Ditolak',
  TIDAK_MASUK: 'Tidak masuk',
  LIBUR: 'Libur',
};
export const ROW_STATUS_ORDER: AttendanceRowStatus[] = ['HADIR', 'TERLAMBAT', 'IZIN', 'SAKIT', 'DITOLAK', 'TIDAK_MASUK', 'LIBUR'];

export interface AttendanceRow {
  date: string;
  status: AttendanceRowStatus;
  record?: EmployeeAttendance;
  dayOffReason?: string;
}

/** Hari-hari bulan `month` dari max(awal bulan, mulai kerja) s.d. min(akhir bulan, hari ini), terbaru di atas. */
export function buildAttendanceRows(input: {
  month: string;
  today: string;
  employeeStartDate: string;
  records: EmployeeAttendance[];
  daysOff?: Record<string, string>;
}): AttendanceRow[] {
  const [year, monthNumber] = input.month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const byDate = new Map(input.records.map((record) => [record.date, record]));
  const dates = new Set<string>(input.records.filter((record) => record.date.startsWith(input.month)).map((record) => record.date));
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${input.month}-${String(day).padStart(2, '0')}`;
    if (date >= input.employeeStartDate && date <= input.today) dates.add(date);
  }
  return [...dates].sort((a, b) => b.localeCompare(a)).map((date) => {
    const record = byDate.get(date);
    const dayOffReason = input.daysOff?.[date];
    if (record) return { date, status: record.status, record, dayOffReason };
    return { date, status: dayOffReason ? 'LIBUR' : 'TIDAK_MASUK', dayOffReason };
  });
}

export function countByStatus(rows: AttendanceRow[]): Record<AttendanceRowStatus, number> {
  const counts = Object.fromEntries(ROW_STATUS_ORDER.map((status) => [status, 0])) as Record<AttendanceRowStatus, number>;
  for (const row of rows) counts[row.status] += 1;
  return counts;
}

export function formatJakartaTime(value?: string): string {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function formatRowDate(date: string): string {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(`${date}T12:00:00+07:00`));
}

function verificationText(label: string, value?: AttendanceVerification): string {
  if (!value) return '';
  const parts: string[] = [];
  if (value.method === 'WAJAH') parts.push('wajah terverifikasi');
  if (value.method === 'MANUAL') {
    const status = value.review?.status;
    parts.push(`manual ${status === 'DISETUJUI' ? 'disetujui' : status === 'DITOLAK' ? 'ditolak' : 'menunggu persetujuan'}`);
    if (value.manualReason) parts.push(`alasan: ${value.manualReason}`);
    if (status === 'DITOLAK' && value.review?.reason) parts.push(`ditolak karena: ${value.review.reason}`);
  }
  if (value.distanceMeters !== undefined) parts.push(`±${value.distanceMeters} m dari kantor`);
  return parts.length ? `${label}: ${parts.join(', ')}` : '';
}

/** Teks keterangan (dipakai tabel, kartu HP, dan CSV). */
export function rowNotes(row: AttendanceRow): string[] {
  const notes: string[] = [];
  if (!row.record) {
    if (row.dayOffReason) notes.push(row.dayOffReason.replace(/^Absensi dinonaktifkan (pada |karena )?/i, '').replace(/\.$/, '').replace(/^./, (c) => c.toUpperCase()));
    return notes;
  }
  if (row.record.explanation) notes.push(`${row.status === 'SAKIT' ? 'Sakit' : row.status === 'IZIN' ? 'Izin' : 'Keterangan'}: ${row.record.explanation}`);
  const checkIn = verificationText('Masuk', row.record.checkInVerification);
  const checkOut = verificationText('Pulang', row.record.checkOutVerification);
  if (checkIn) notes.push(checkIn);
  if (checkOut) notes.push(checkOut);
  return notes;
}

export type PhotoCell =
  | { kind: 'photo'; phase: 'masuk' | 'pulang' }
  | { kind: 'proof'; isPdf: boolean }
  | { kind: 'purged' }
  | { kind: 'none' };

/** Isi kolom foto. Bukti sakit ditaruh di kolom foto absensi masuk. */
export function photoCell(row: AttendanceRow, phase: 'masuk' | 'pulang'): PhotoCell {
  const record = row.record;
  if (!record) return { kind: 'none' };
  if (phase === 'masuk' && record.proofOriginalName) {
    return { kind: 'proof', isPdf: record.proofMimeType === 'application/pdf' || /\.pdf$/i.test(record.proofOriginalName) };
  }
  const verification = phase === 'masuk' ? record.checkInVerification : record.checkOutVerification;
  if (verification?.hasPhoto) return { kind: 'photo', phase };
  if (verification?.photoPurgedAt) return { kind: 'purged' };
  return { kind: 'none' };
}

const PHOTO_CSV: Record<PhotoCell['kind'], string> = { photo: 'Ada', proof: 'Bukti sakit', purged: 'Dihapus otomatis', none: '-' };

/** Sel CSV aman: dikutip, dan nilai berawalan = + - @ diberi apostrof (cegah formula injection di Excel). */
function csvCell(value: string): string {
  const safe = value !== '-' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * CSV untuk Excel (pemisah ";" sesuai pengaturan regional Indonesia, BOM UTF-8 agar huruf terbaca benar).
 */
export function attendanceCsv(rows: AttendanceRow[]): string {
  const header = ['Tanggal', 'Hari', 'Status', 'Jam masuk', 'Foto absensi masuk', 'Jam pulang', 'Foto absensi pulang', 'Keterangan'];
  const lines = rows.map((row) => {
    const weekday = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' }).format(new Date(`${row.date}T12:00:00+07:00`));
    return [
      row.date,
      weekday,
      ROW_STATUS_LABELS[row.status],
      formatJakartaTime(row.record?.checkInAt),
      PHOTO_CSV[photoCell(row, 'masuk').kind],
      formatJakartaTime(row.record?.checkOutAt),
      PHOTO_CSV[photoCell(row, 'pulang').kind],
      rowNotes(row).join(' | '),
    ].map(csvCell).join(';');
  });
  return `﻿${[header.map(csvCell).join(';'), ...lines].join('\r\n')}\r\n`;
}
