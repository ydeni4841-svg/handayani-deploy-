import type { RequestHandler, Router } from 'express';
import { makeId } from '../store.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { toSafeUser } from '../presenters.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { findEmployeeById, findEmployeeByUserId, findUserById, insertAudit } from '../repositories/accounts.ts';
import { selectRows, writeRow } from '../neon-store.ts';
import { lockKey, runSqlRead, runSqlWrite } from './sql-runner.ts';
import {
  MONTHLY_PERMISSION_LIMIT,
  determineAttendanceStatus,
  getAttendanceClock,
  getAttendanceDayOffReason,
  isCheckInOpen,
  isCheckOutEligible,
  isCheckOutOpen,
  isAttendanceTestMode,
  isMonthlyPermissionLimitReached,
} from '../attendance.ts';
import type { EmployeeAttendance } from '../../src/shared/types.ts';
import { discardStoredPhoto, presenceRequirements, toSafeVerification, verifyPresence, type PresenceResult } from '../face/presence.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Tahap 5a migrasi SQL — absensi pegawai. Satu absensi per pegawai per tanggal dijamin advisory lock
 * (aman lintas instance). Kontrak API tidak berubah.
 */

export interface AttendanceRouteDeps {
  elevateFor: (...permissions: string[]) => RequestHandler;
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
}

export function toSafeAttendance(record: EmployeeAttendance) {
  const { proofStorageKey: _proofStorageKey, ...safeRecord } = record;
  return {
    ...safeRecord,
    checkInVerification: toSafeVerification(record.checkInVerification),
    checkOutVerification: toSafeVerification(record.checkOutVerification),
  };
}

/** Ringkasan verifikasi untuk audit log (tanpa kunci berkas & koordinat persis). */
const auditVerification = (value: NonNullable<EmployeeAttendance['checkInVerification']>) => ({
  method: value.method,
  matchScore: value.matchScore,
  liveScore: value.liveScore,
  distanceMeters: value.distanceMeters,
  ipAddress: value.ipAddress,
  manual: value.method === 'MANUAL' ? 'MENUNGGU_PERSETUJUAN' : undefined,
});

/** Hari libur dalam satu bulan (Sabtu, Minggu, libur nasional) → alasan; dipakai tabel absensi Admin. */
function monthDaysOff(month: string): Record<string, string> {
  const [year, monthNumber] = month.split('-').map(Number);
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const result: Record<string, string> = {};
  for (let day = 1; day <= days; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const reason = getAttendanceDayOffReason(date);
    if (reason) result[date] = reason;
  }
  return result;
}

const recordForDate = async (db: SqlExecutor, employeeId: string, date: string, forUpdate = false) =>
  (await selectRows(db, 'hck_employee_attendance', { where: 'employee_id = $1 AND attendance_date = $2', params: [employeeId, date], limit: 1, forUpdate }))[0] ?? null;

const permissionsUsedInMonth = async (db: SqlExecutor, employeeId: string, month: string) =>
  (await selectRows(db, 'hck_employee_attendance', {
    where: "employee_id = $1 AND status = 'IZIN' AND attendance_date LIKE $2",
    params: [employeeId, `${month}-%`],
  })).length;

async function requireOwnEmployee(db: SqlExecutor, req: AuthedRequest) {
  const employee = await findEmployeeByUserId(db, req.session!.userId);
  if (!employee) throw new HttpError(404, 'Data pegawai tidak ditemukan.');
  return employee;
}

export function registerAttendanceRoutes(router: Router, deps: AttendanceRouteDeps): void {
  const pegawai = [requireAuth, requireRole(['PEGAWAI'])];

  router.get('/pegawai/attendance/today', ...pegawai, handle(async (req, res) => {
    const clock = getAttendanceClock();
    const attendanceClosedReason = getAttendanceDayOffReason(clock.date);
    const { record, permissionsUsedThisMonth, requirements } = await runSqlRead(async (db) => {
      const employee = await requireOwnEmployee(db, req);
      return {
        record: await recordForDate(db, employee.id, clock.date),
        permissionsUsedThisMonth: await permissionsUsedInMonth(db, employee.id, clock.date.slice(0, 7)),
        requirements: await presenceRequirements(db, req, employee, clock.date),
      };
    });
    res.json({
      serverTime: clock.timestamp,
      date: clock.date,
      timeZone: 'Asia/Jakarta',
      testMode: isAttendanceTestMode(),
      checkInOpen: !attendanceClosedReason && isCheckInOpen(clock.minuteOfDay) && !record,
      checkOutOpen: !attendanceClosedReason && isCheckOutOpen(clock.minuteOfDay) && isCheckOutEligible(record?.status) && !record?.checkOutAt,
      attendanceClosedReason,
      permissionsUsedThisMonth,
      permissionLimit: MONTHLY_PERMISSION_LIMIT,
      record: record ? toSafeAttendance(record) : null,
      requirements,
    });
  }));

  router.post('/pegawai/attendance/check-in', ...pegawai, handle(async (req, res) => {
    const body = (req.body || {}) as { status?: unknown; explanation?: unknown; proof?: { originalName?: unknown; mimeType?: unknown; base64Data?: unknown } };
    const selection = body.status;
    if (selection !== 'HADIR' && selection !== 'IZIN' && selection !== 'SAKIT') throw new HttpError(400, 'Pilih status hadir, izin, atau sakit.');
    const explanation = typeof body.explanation === 'string' ? body.explanation.trim() : '';
    const proofOriginalName = typeof body.proof?.originalName === 'string' ? body.proof.originalName : '';
    const proofMimeType = typeof body.proof?.mimeType === 'string' ? body.proof.mimeType : '';
    const proofBase64Data = typeof body.proof?.base64Data === 'string' ? body.proof.base64Data : '';

    /** Semua aturan absensi; dijalankan sebelum unggah bukti dan diulang di dalam transaksi berkunci. */
    const validate = async (db: SqlExecutor, clock: ReturnType<typeof getAttendanceClock>, lock: boolean) => {
      const employee = await requireOwnEmployee(db, req);
      const closed = getAttendanceDayOffReason(clock.date);
      if (closed) throw new HttpError(403, closed);
      if (!isCheckInOpen(clock.minuteOfDay)) throw new HttpError(403, 'Absensi baru dapat diisi mulai pukul 07:00 WIB.');
      if (lock) await lockKey(db, `attendance:${employee.id}:${clock.date}`);
      if (await recordForDate(db, employee.id, clock.date)) throw new HttpError(409, 'Absensi hari ini sudah diisi.');
      if (selection === 'IZIN' && isMonthlyPermissionLimitReached(await permissionsUsedInMonth(db, employee.id, clock.date.slice(0, 7)))) {
        throw new HttpError(403, `Batas izin ${MONTHLY_PERMISSION_LIMIT} kali per bulan sudah tercapai.`);
      }
      if (selection === 'IZIN' && (!explanation || explanation.length > 1000)) throw new HttpError(400, 'Keterangan izin wajib diisi (maksimal 1.000 karakter).');
      if (selection === 'SAKIT') {
        if (!explanation || explanation.length > 1000) throw new HttpError(400, 'Keterangan sakit wajib diisi (maksimal 1.000 karakter).');
        if (!proofOriginalName || !proofMimeType || !proofBase64Data) throw new HttpError(400, 'Unggah bukti sakit berupa foto atau PDF.');
      }
      return employee;
    };

    const precheckEmployee = await runSqlRead((db) => validate(db, getAttendanceClock(), false));
    // Hadir: verifikasi IP kantor / GPS / wajah (sesuai pengaturan Admin) sebelum dicatat.
    const presence: PresenceResult = selection === 'HADIR' ? await verifyPresence(req, precheckEmployee, 'CHECK_IN', getAttendanceClock().date) : {};
    let proof: { storageKey: string; mimeType: string; sizeBytes: number } | null = null;
    if (selection === 'SAKIT') {
      try {
        proof = await storageAdapter.savePrivateFile({
          folder: 'attendance-proofs',
          originalName: proofOriginalName,
          mimeType: proofMimeType,
          base64Data: proofBase64Data,
          maxBytes: 5 * 1024 * 1024,
        });
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Gagal menyimpan bukti sakit.');
      }
    }

    const result = await runSqlWrite(async (tx) => {
      // Jam dibaca ulang: status terlambat ditentukan saat absensi benar-benar dicatat.
      const clock = getAttendanceClock();
      const employee = await validate(tx, clock, true);
      const status = determineAttendanceStatus(selection, clock.minuteOfDay);
      const record: EmployeeAttendance = {
        id: makeId('attendance'),
        employeeId: employee.id,
        date: clock.date,
        status,
        markedAt: clock.timestamp,
        ...(selection === 'IZIN' ? { explanation } : {}),
        ...(selection === 'SAKIT' && proof
          ? { explanation, proofStorageKey: proof.storageKey, proofOriginalName, proofMimeType: proof.mimeType, proofSizeBytes: proof.sizeBytes }
          : {}),
        ...(status === 'HADIR' || status === 'TERLAMBAT' ? { checkInAt: clock.timestamp } : {}),
        ...(presence.verification ? { checkInVerification: presence.verification } : {}),
        createdAt: clock.timestamp,
        updatedAt: clock.timestamp,
      };
      await writeRow(tx, 'hck_employee_attendance', record);
      const audit = await insertAudit(tx, auditFor(req, {
        action: `ATTENDANCE_${status}`,
        entity: 'EmployeeAttendance',
        entityId: record.id,
        afterData: {
          employeeId: employee.id,
          date: record.date,
          status: record.status,
          explanation: record.explanation,
          proofMimeType: record.proofMimeType,
          proofSizeBytes: record.proofSizeBytes,
          verification: presence.verification ? auditVerification(presence.verification) : undefined,
        },
      }));
      return { record, serverTime: clock.timestamp, audit };
    }).catch(async (error) => {
      await discardStoredPhoto(presence.storedPhotoKey);
      throw error;
    });
    res.status(201).json({ record: toSafeAttendance(result.record), serverTime: result.serverTime });
  }));

  router.post('/pegawai/attendance/check-out', ...pegawai, handle(async (req, res) => {
    const validate = async (db: SqlExecutor, clock: ReturnType<typeof getAttendanceClock>, lock: boolean) => {
      const employee = await requireOwnEmployee(db, req);
      const closed = getAttendanceDayOffReason(clock.date);
      if (closed) throw new HttpError(403, closed);
      if (!isCheckOutOpen(clock.minuteOfDay)) throw new HttpError(403, 'Absensi pulang hanya dapat diisi pukul 16:00–17:00 WIB.');
      const record = await recordForDate(db, employee.id, clock.date, lock);
      if (!record) throw new HttpError(409, 'Absensi pulang hanya tersedia setelah Anda memilih status hadir.');
      if (!isCheckOutEligible(record.status)) throw new HttpError(409, 'Absensi pulang tidak tersedia untuk status izin atau sakit.');
      if (record.checkOutAt) throw new HttpError(409, 'Absensi pulang hari ini sudah diisi.');
      return { employee, record };
    };
    const precheck = await runSqlRead((db) => validate(db, getAttendanceClock(), false));
    const presence = await verifyPresence(req, precheck.employee, 'CHECK_OUT', precheck.record.date);
    const result = await runSqlWrite(async (tx) => {
      const clock = getAttendanceClock();
      const { employee, record } = await validate(tx, clock, true);
      const updated: EmployeeAttendance = {
        ...record,
        checkOutAt: clock.timestamp,
        ...(presence.verification ? { checkOutVerification: presence.verification } : {}),
        updatedAt: clock.timestamp,
      };
      await writeRow(tx, 'hck_employee_attendance', updated);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'ATTENDANCE_CHECK_OUT',
        entity: 'EmployeeAttendance',
        entityId: record.id,
        afterData: {
          employeeId: employee.id,
          date: record.date,
          checkOutAt: updated.checkOutAt,
          verification: presence.verification ? auditVerification(presence.verification) : undefined,
        },
      }));
      return { record: updated, serverTime: clock.timestamp, audit };
    }).catch(async (error) => {
      await discardStoredPhoto(presence.storedPhotoKey);
      throw error;
    });
    res.json({ record: toSafeAttendance(result.record), serverTime: result.serverTime });
  }));

  router.get('/admin/employees/:employeeId/attendance', requireAuth, ...deps.requireAdminPermission('manage_employees'), handle(async (req, res) => {
    const month = String(req.query.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Format bulan harus YYYY-MM.');
    const data = await runSqlRead(async (db) => {
      const employee = await findEmployeeById(db, req.params.employeeId);
      if (!employee) throw new HttpError(404, 'Data pegawai tidak ditemukan.');
      const user = await findUserById(db, employee.userId);
      const records = await selectRows(db, 'hck_employee_attendance', {
        where: 'employee_id = $1 AND attendance_date LIKE $2',
        params: [employee.id, `${month}-%`],
        orderBy: 'attendance_date DESC',
      });
      return { employee, user, records };
    });
    res.json({
      month,
      today: getAttendanceClock().date,
      employeeStartDate: getAttendanceClock(new Date(data.employee.createdAt)).date,
      timeZone: 'Asia/Jakarta',
      employee: data.employee,
      user: data.user ? toSafeUser(data.user) : null,
      records: data.records.map(toSafeAttendance),
      daysOff: monthDaysOff(month),
    });
  }));

  router.get('/attendance/:attendanceId/proof', requireAuth, deps.elevateFor('manage_employees'), handle(async (req, res) => {
    const { record, ownerUserId } = await runSqlRead(async (db) => {
      const [found] = await selectRows(db, 'hck_employee_attendance', { where: 'id = $1', params: [req.params.attendanceId] });
      const employee = found ? await findEmployeeById(db, found.employeeId) : null;
      return { record: found, ownerUserId: employee?.userId };
    });
    if (!record?.proofStorageKey) throw new HttpError(404, 'Bukti absensi tidak ditemukan.');
    if (req.session!.role !== 'ADMIN' && ownerUserId !== req.session!.userId) throw new HttpError(403, 'Akses bukti absensi ditolak.');
    let file: Awaited<ReturnType<typeof storageAdapter.readPrivateFile>>;
    try {
      file = await storageAdapter.readPrivateFile(record.proofStorageKey);
    } catch (error) {
      console.error('[AttendanceProofReadError]', error instanceof Error ? error.message : error);
      throw new HttpError(500, 'Gagal memuat bukti absensi.');
    }
    if (!file) throw new HttpError(404, 'Berkas bukti absensi tidak tersedia.');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.type(file.mimeType).send(file.buffer);
  }));
}
