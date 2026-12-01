import Holidays from 'date-holidays';
import type { AttendanceStatus } from '../src/shared/types.ts';

export const ATTENDANCE_TIME_ZONE = 'Asia/Jakarta';
export const ATTENDANCE_CHECK_IN_START = 7 * 60;
export const ATTENDANCE_LATE_START = 8 * 60 + 30;
export const ATTENDANCE_CHECK_OUT_START = 16 * 60;
export const ATTENDANCE_CHECK_OUT_END = 17 * 60;
export const MONTHLY_PERMISSION_LIMIT = 3;

const indonesiaHolidayCalendar = new Holidays('ID', { languages: ['id'], types: ['public'] });
const nationalHolidayDatesByYear = new Map<number, Set<string>>();

export interface AttendanceClock {
  timestamp: string;
  date: string;
  minuteOfDay: number;
}

/**
 * Sumber waktu absensi. Produksi selalu memakai jam sistem; test dapat menggantinya agar aturan jam kerja
 * bisa diuji tanpa memalsukan `Date` global (yang ikut mengacaukan timer internal database).
 */
let attendanceNow: () => Date = () => new Date();

/** Hanya untuk test. `null` mengembalikan ke jam sistem. */
export function setAttendanceNowForTests(source: (() => Date) | null): void {
  attendanceNow = source ?? (() => new Date());
}

export function getAttendanceClock(now = attendanceNow()): AttendanceClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ATTENDANCE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = Number(values.hour);
  const minute = Number(values.minute);

  return {
    timestamp: now.toISOString(),
    date: `${values.year}-${values.month}-${values.day}`,
    minuteOfDay: hour * 60 + minute,
  };
}

export function determineAttendanceStatus(
  selection: 'HADIR' | 'IZIN' | 'SAKIT',
  minuteOfDay: number
): AttendanceStatus {
  if (selection === 'HADIR' && minuteOfDay >= ATTENDANCE_LATE_START) return 'TERLAMBAT';
  return selection;
}

/**
 * MODE UJI (env ATTENDANCE_TEST_MODE=true): absen masuk & pulang dibuka 24 jam, setiap hari
 * (termasuk Sabtu, Minggu, dan libur nasional). Aturan lain tetap: satu absen per hari,
 * hadir setelah 08:30 tercatat terlambat, kuota izin, verifikasi wajah/GPS/IP.
 * WAJIB dimatikan (hapus / isi false) sebelum dipakai untuk absensi sungguhan.
 */
export function isAttendanceTestMode(): boolean {
  return /^(1|true|ya|yes|on)$/i.test(process.env.ATTENDANCE_TEST_MODE?.trim() || '');
}

export function isCheckInOpen(minuteOfDay: number): boolean {
  if (isAttendanceTestMode()) return true;
  return minuteOfDay >= ATTENDANCE_CHECK_IN_START;
}

export function getAttendanceDayOffReason(date: string): string | null {
  if (isAttendanceTestMode()) return null;
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  if (weekday === 0) return 'Absensi dinonaktifkan pada hari Minggu.';
  if (weekday === 6) return 'Absensi dinonaktifkan pada hari Sabtu.';

  const year = Number(date.slice(0, 4));
  let nationalHolidayDates = nationalHolidayDatesByYear.get(year);
  if (!nationalHolidayDates) {
    nationalHolidayDates = new Set(
      indonesiaHolidayCalendar
        .getHolidays(year)
        .filter((holiday) => holiday.type === 'public')
        .map((holiday) => holiday.date.slice(0, 10))
    );
    nationalHolidayDatesByYear.set(year, nationalHolidayDates);
  }

  return nationalHolidayDates.has(date)
    ? 'Absensi dinonaktifkan karena hari libur nasional.'
    : null;
}

export function isCheckOutOpen(minuteOfDay: number): boolean {
  if (isAttendanceTestMode()) return true;
  return minuteOfDay >= ATTENDANCE_CHECK_OUT_START && minuteOfDay <= ATTENDANCE_CHECK_OUT_END;
}

export function isCheckOutEligible(status: AttendanceStatus | null | undefined): boolean {
  return status === 'HADIR' || status === 'TERLAMBAT';
}

export function isMonthlyPermissionLimitReached(count: number): boolean {
  return count >= MONTHLY_PERMISSION_LIMIT;
}
