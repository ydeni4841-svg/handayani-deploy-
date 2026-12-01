import type { RequestHandler, Router } from 'express';
import { makeId } from '../store.ts';
import { getClientIp, requireAuth, requireRole, type AuthedRequest } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { lockKey, runSqlRead, runSqlWrite } from './sql-runner.ts';
import { findEmployeeById, findEmployeeByUserId, insertAudit } from '../repositories/accounts.ts';
import { insertNotifications, type NotificationDraft } from '../repositories/crm.ts';
import { selectRows, writeRow } from '../neon-store.ts';
import { resolveEffectivePermissions } from '../../src/shared/permissions.ts';
import { FaceEngineUnavailableError, FaceImageError, cosineSimilarity, faceModelsInstalled } from '../face/engine.ts';
import { encryptEmbeddings } from '../face/crypto.ts';
import { normalizeIp, readAttendanceConfig, validateAttendanceConfig, writeAttendanceConfig } from '../face/config.ts';
import {
  FACE_CONSENT_VERSION,
  FACE_THRESHOLDS,
  FaceVerificationError,
  compressAttendancePhoto,
  consumeChallenge,
  findDuplicateFace,
  issueChallenge,
  verifyLiveCapture,
  type FacePurpose,
} from '../face/service.ts';
import { toSafeAttendance } from './attendance.ts';
import type { EmployeeAttendance, FaceEnrollmentStatus, FaceEnrollmentSummary } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Absensi wajah: pendaftaran wajah pegawai (+ persetujuan Admin), pengaturan absensi (wajah/GPS/IP),
 * tinjauan absen manual, dan akses foto absensi. Verifikasi saat absen ada di server/face/presence.ts.
 */

export interface FaceAttendanceRouteDeps {
  elevateFor: (...permissions: string[]) => RequestHandler;
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
}

export const FACE_CONSENT_TEXT =
  'Saya menyetujui PT Handayani Citra Khatulistiwa memproses data biometrik wajah saya (template wajah terenkripsi dan foto pendaftaran) ' +
  'semata-mata untuk verifikasi absensi kehadiran. Foto absensi harian disimpan paling lama sampai tanggal 1 bulan berikutnya. ' +
  'Saya dapat menarik persetujuan dan menghapus data wajah saya kapan saja melalui menu ini; absensi lalu dilakukan secara manual dengan persetujuan Admin.';

type EnrollmentRow = {
  id: string;
  employee_id: string;
  user_id: string;
  status: FaceEnrollmentStatus;
  embeddings_enc: string | null;
  photo_storage_keys: string[];
  live_score: number | null;
  duplicate_employee_id: string | null;
  duplicate_score: number | null;
  consent_version: string;
  consent_at: string;
  decided_by_user_id: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  rejection_reason: string | null;
  created_at: string;
};

const iso = (value: string | null) => (value ? new Date(value).toISOString() : undefined);

function toSummary(row: EnrollmentRow, names: Map<string, { name: string; position: string }>): FaceEnrollmentSummary {
  return {
    id: row.id,
    employeeId: row.employee_id,
    userId: row.user_id,
    employeeName: names.get(row.employee_id)?.name,
    employeePosition: names.get(row.employee_id)?.position,
    status: row.status,
    photoCount: Array.isArray(row.photo_storage_keys) ? row.photo_storage_keys.length : 0,
    liveScore: row.live_score ?? undefined,
    duplicateEmployeeId: row.duplicate_employee_id ?? undefined,
    duplicateEmployeeName: row.duplicate_employee_id ? names.get(row.duplicate_employee_id)?.name : undefined,
    duplicateScore: row.duplicate_score ?? undefined,
    consentAt: iso(row.consent_at)!,
    decidedByName: row.decided_by_name ?? undefined,
    decidedAt: iso(row.decided_at),
    rejectionReason: row.rejection_reason ?? undefined,
    createdAt: iso(row.created_at)!,
  };
}

async function employeeNames(db: SqlExecutor): Promise<Map<string, { name: string; position: string }>> {
  const { rows } = await db.query<{ id: string; name: string; position: string }>(
    'SELECT e.id, u.name, e.position FROM hck_employees e JOIN hck_users u ON u.id = e.user_id'
  );
  return new Map(rows.map((row) => [row.id, { name: row.name, position: row.position }]));
}

/** Admin + pegawai aktif yang memegang izin Kelola Pegawai (penerima notifikasi persetujuan). */
async function employeeManagerUserIds(db: SqlExecutor, excludeUserId: string): Promise<string[]> {
  const users = await selectRows(db, 'hck_users', { where: 'is_active = true' });
  const roles = await selectRows(db, 'hck_roles');
  const employees = await selectRows(db, 'hck_employees');
  const pegawaiRole = roles.find((role) => role.id === 'PEGAWAI')?.permissions || [];
  return users
    .filter((user) => user.id !== excludeUserId)
    .filter((user) => {
      if (user.role === 'ADMIN') return true;
      if (user.role !== 'PEGAWAI') return false;
      const employee = employees.find((entry) => entry.userId === user.id && entry.isActive);
      return Boolean(employee) && resolveEffectivePermissions('PEGAWAI', pegawaiRole, employee?.permissions).includes('manage_employees');
    })
    .map((user) => user.id);
}

/** Hapus berkas foto (best effort, di luar transaksi). */
async function deleteFiles(keys: string[]): Promise<void> {
  for (const key of keys) await storageAdapter.deletePrivateFile(key).catch((error) => console.error('[FaceEnrollment] hapus foto gagal', error instanceof Error ? error.message : error));
}

async function servePhoto(res: import('express').Response, key: string | undefined, label: string) {
  if (!key) throw new HttpError(404, `${label} tidak tersedia (mungkin sudah dihapus otomatis).`);
  const file = await storageAdapter.readPrivateFile(key);
  if (!file) throw new HttpError(404, `${label} tidak tersedia.`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');
  res.type(file.mimeType).send(file.buffer);
}

const faceErrorToHttp = (error: unknown): never => {
  if (error instanceof FaceEngineUnavailableError) throw new HttpError(503, error.message, { code: 'FACE_UNAVAILABLE' });
  if (error instanceof FaceImageError) throw new HttpError(422, error.message, { code: 'FRAME_INVALID' });
  if (error instanceof FaceVerificationError) throw new HttpError(422, error.message, { code: error.code });
  throw error;
};

export function registerFaceAttendanceRoutes(router: Router, deps: FaceAttendanceRouteDeps): void {
  const pegawai = [requireAuth, requireRole(['PEGAWAI'])];
  const manager = [requireAuth, ...deps.requireAdminPermission('manage_employees')];

  const ownEmployee = async (db: SqlExecutor, req: AuthedRequest) => {
    const employee = await findEmployeeByUserId(db, req.session!.userId);
    if (!employee || !employee.isActive) throw new HttpError(404, 'Data pegawai tidak ditemukan.');
    return employee;
  };

  // ---------------------------------------------------------------- Pegawai: status pendaftaran wajah
  router.get('/pegawai/face/enrollment', ...pegawai, handle(async (req, res) => {
    const data = await runSqlRead(async (db) => {
      const employee = await ownEmployee(db, req);
      const { rows } = await db.query<EnrollmentRow>(
        `SELECT * FROM hck_face_enrollments WHERE employee_id = $1 AND status IN ('AKTIF', 'MENUNGGU', 'DITOLAK') ORDER BY created_at DESC LIMIT 5`,
        [employee.id]
      );
      const names = new Map([[employee.id, { name: req.session!.name, position: employee.position }]]);
      return {
        active: rows.find((row) => row.status === 'AKTIF') ? toSummary(rows.find((row) => row.status === 'AKTIF')!, names) : null,
        pending: rows.find((row) => row.status === 'MENUNGGU') ? toSummary(rows.find((row) => row.status === 'MENUNGGU')!, names) : null,
        lastRejected: rows[0]?.status === 'DITOLAK' ? toSummary(rows[0], names) : null,
        config: await readAttendanceConfig(db),
      };
    });
    res.json({
      active: data.active,
      pending: data.pending,
      lastRejected: data.lastRejected,
      faceRequired: data.config.faceRequired,
      modelsReady: faceModelsInstalled(),
      consentText: FACE_CONSENT_TEXT,
      consentVersion: FACE_CONSENT_VERSION,
    });
  }));

  // ---------------------------------------------------------------- Pegawai: tantangan liveness (sekali pakai, 3 menit)
  router.post('/pegawai/face/challenge', ...pegawai, handle(async (req, res) => {
    const purpose = req.body?.purpose as FacePurpose;
    if (purpose !== 'ENROLL' && purpose !== 'CHECK_IN' && purpose !== 'CHECK_OUT') throw new HttpError(400, 'Tujuan verifikasi tidak valid.');
    if (!faceModelsInstalled()) throw new HttpError(503, 'Fitur pengenalan wajah belum siap di server (model belum terpasang).', { code: 'FACE_UNAVAILABLE' });
    const challenge = await runSqlWrite(async (tx) => {
      await ownEmployee(tx, req);
      // Batas wajar: maksimal 30 tantangan aktif per pengguna (cegah banjir baris).
      const { rows } = await tx.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM hck_security_records WHERE kind = 'face_challenge' AND expires_at > NOW() AND data->>'userId' = $1",
        [req.session!.userId]
      );
      if (Number(rows[0]?.count || 0) >= 30) throw new HttpError(429, 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.');
      return issueChallenge(tx, req.session!.userId, purpose);
    });
    res.json(challenge);
  }));

  // ---------------------------------------------------------------- Pegawai: daftar wajah (3 foto depan + 2 toleh) → MENUNGGU persetujuan Admin
  router.post('/pegawai/face/enroll', ...pegawai, handle(async (req, res) => {
    if (req.body?.consent !== true) throw new HttpError(400, 'Centang persetujuan pemrosesan data wajah terlebih dahulu.');
    const employee = await runSqlRead((db) => ownEmployee(db, req));
    let capture: Awaited<ReturnType<typeof verifyLiveCapture>>;
    try {
      const steps = await runSqlWrite((tx) => consumeChallenge(tx, req.body?.challengeId, req.session!.userId, 'ENROLL'));
      capture = await verifyLiveCapture(req.body?.frames, steps, 3);
    } catch (error) {
      return faceErrorToHttp(error);
    }
    const embeddings = capture.fronts.map((front) => front.embedding);
    for (let i = 0; i < embeddings.length; i += 1) {
      for (let j = i + 1; j < embeddings.length; j += 1) {
        if (cosineSimilarity(embeddings[i], embeddings[j]) < FACE_THRESHOLDS.enrollConsistency) {
          throw new HttpError(422, 'Ketiga foto wajah tidak konsisten (mungkin wajah berganti atau buram). Ulangi pendaftaran.', { code: 'INCONSISTENT' });
        }
      }
    }
    let embeddingsEnc: string;
    try {
      embeddingsEnc = encryptEmbeddings(embeddings);
    } catch (error) {
      return faceErrorToHttp(error);
    }
    const duplicate = await runSqlRead((db) => findDuplicateFace(db, employee.id, embeddings));

    const savedKeys: string[] = [];
    try {
      for (const [index, buffer] of capture.frontBuffers.entries()) {
        const compressed = await compressAttendancePhoto(buffer);
        const stored = await storageAdapter.savePrivateFile({
          folder: 'face-enrollments',
          originalName: `wajah-${index + 1}.jpg`,
          mimeType: 'image/jpeg',
          base64Data: compressed.toString('base64'),
          maxBytes: 1024 * 1024,
        });
        savedKeys.push(stored.storageKey);
      }
    } catch (error) {
      await deleteFiles(savedKeys);
      throw error;
    }

    const now = new Date().toISOString();
    const id = makeId('face');
    let replacedPhotos: string[] = [];
    try {
      replacedPhotos = await runSqlWrite(async (tx) => {
        await lockKey(tx, `face-enroll:${employee.id}`);
        // Pendaftaran MENUNGGU sebelumnya diganti yang baru (fotonya dihapus).
        const { rows: oldPending } = await tx.query<{ photo_storage_keys: string[] }>(
          "DELETE FROM hck_face_enrollments WHERE employee_id = $1 AND status IN ('MENUNGGU', 'DITOLAK') RETURNING photo_storage_keys",
          [employee.id]
        );
        await tx.query(
          `INSERT INTO hck_face_enrollments (id, employee_id, user_id, status, embeddings_enc, photo_storage_keys, live_score,
             duplicate_employee_id, duplicate_score, consent_version, consent_at, created_at, updated_at)
           VALUES ($1, $2, $3, 'MENUNGGU', $4, $5::jsonb, $6, $7, $8, $9, $10, $10, $10)`,
          [id, employee.id, req.session!.userId, embeddingsEnc, JSON.stringify(savedKeys), Math.round(capture.liveScore * 1000) / 1000,
            duplicate?.employeeId ?? null, duplicate ? Math.round(duplicate.score * 1000) / 1000 : null, FACE_CONSENT_VERSION, now]
        );
        const recipients = await employeeManagerUserIds(tx, req.session!.userId);
        await insertNotifications(tx, recipients.map((userId): NotificationDraft => ({
          userId,
          title: duplicate ? 'Pendaftaran Wajah — PERLU DICEK' : 'Pendaftaran Wajah Baru',
          message: `${req.session!.name} mendaftarkan wajah untuk absensi${duplicate ? ' (mirip wajah pegawai lain!)' : ''}. Tinjau di menu Absensi & Wajah.`,
          category: 'SISTEM',
          link: '/admin/absensi',
          createdAt: now,
        })));
        await insertAudit(tx, auditFor(req, {
          action: 'FACE_ENROLL_SUBMITTED',
          entity: 'FaceEnrollment',
          entityId: id,
          afterData: { employeeId: employee.id, liveScore: capture.liveScore, duplicateEmployeeId: duplicate?.employeeId, consentVersion: FACE_CONSENT_VERSION },
        }));
        return oldPending.flatMap((row) => row.photo_storage_keys || []);
      });
    } catch (error) {
      await deleteFiles(savedKeys);
      throw error;
    }
    await deleteFiles(replacedPhotos);
    res.status(201).json({ id, status: 'MENUNGGU', duplicateWarning: Boolean(duplicate) });
  }));

  // ---------------------------------------------------------------- Pegawai: tarik persetujuan → hapus SEMUA data wajah sendiri
  router.delete('/pegawai/face/enrollment', ...pegawai, handle(async (req, res) => {
    const keys = await runSqlWrite(async (tx) => {
      const employee = await ownEmployee(tx, req);
      const { rows } = await tx.query<{ photo_storage_keys: string[] }>(
        'DELETE FROM hck_face_enrollments WHERE employee_id = $1 RETURNING photo_storage_keys',
        [employee.id]
      );
      await insertAudit(tx, auditFor(req, { action: 'FACE_DATA_DELETED_BY_OWNER', entity: 'FaceEnrollment', entityId: employee.id, afterData: { removed: rows.length } }));
      return rows.flatMap((row) => row.photo_storage_keys || []);
    });
    await deleteFiles(keys);
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- Admin: pengaturan absensi
  router.get('/admin/attendance/config', ...manager, handle(async (req, res) => {
    const config = await runSqlRead((db) => readAttendanceConfig(db));
    res.json({ config, clientIp: normalizeIp(getClientIp(req)), modelsReady: faceModelsInstalled(), thresholds: { match: FACE_THRESHOLDS.match, live: FACE_THRESHOLDS.live } });
  }));

  router.put('/admin/attendance/config', ...manager, handle(async (req, res) => {
    const config = await runSqlWrite(async (tx) => {
      const current = await readAttendanceConfig(tx);
      let next;
      try {
        next = validateAttendanceConfig((req.body || {}) as Record<string, unknown>, current);
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Pengaturan tidak valid.');
      }
      if (next.faceRequired && !faceModelsInstalled()) throw new HttpError(409, 'Model pengenalan wajah belum terpasang di server. Jalankan `npm run face:models`.');
      const saved = { ...next, updatedAt: new Date().toISOString(), updatedByName: req.session!.name };
      await writeAttendanceConfig(tx, saved);
      await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_ATTENDANCE_CONFIG',
        entity: 'AttendanceConfig',
        entityId: 'default',
        beforeData: { ...current },
        afterData: { ...next },
      }));
      return saved;
    });
    res.json({ config });
  }));

  // ---------------------------------------------------------------- Admin: pendaftaran wajah
  router.get('/admin/face/enrollments', ...manager, handle(async (req, res) => {
    const status = String(req.query.status || 'MENUNGGU');
    if (!['MENUNGGU', 'AKTIF', 'SEMUA'].includes(status)) throw new HttpError(400, 'Status tidak valid.');
    const enrollments = await runSqlRead(async (db) => {
      const names = await employeeNames(db);
      const { rows } = await db.query<EnrollmentRow>(
        status === 'SEMUA'
          ? "SELECT * FROM hck_face_enrollments WHERE status IN ('MENUNGGU', 'AKTIF') ORDER BY created_at DESC"
          : 'SELECT * FROM hck_face_enrollments WHERE status = $1 ORDER BY created_at DESC',
        status === 'SEMUA' ? [] : [status]
      );
      return rows.map((row) => toSummary(row, names));
    });
    res.json({ enrollments });
  }));

  router.get('/admin/face/enrollments/:id/photo/:index', ...manager, handle(async (req, res) => {
    const { rows } = await runSqlRead((db) => db.query<{ photo_storage_keys: string[] }>('SELECT photo_storage_keys FROM hck_face_enrollments WHERE id = $1', [req.params.id]));
    const index = Number(req.params.index);
    await servePhoto(res, Number.isInteger(index) ? rows[0]?.photo_storage_keys?.[index] : undefined, 'Foto pendaftaran');
  }));

  router.put('/admin/face/enrollments/:id/decision', ...manager, handle(async (req, res) => {
    const decision = req.body?.decision;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (decision !== 'SETUJUI' && decision !== 'TOLAK') throw new HttpError(400, 'Keputusan harus SETUJUI atau TOLAK.');
    if (decision === 'TOLAK' && (reason.length < 5 || reason.length > 500)) throw new HttpError(400, 'Alasan penolakan wajib diisi (5–500 karakter).');
    const { removedPhotos, status } = await runSqlWrite(async (tx) => {
      const { rows } = await tx.query<EnrollmentRow>('SELECT * FROM hck_face_enrollments WHERE id = $1 FOR UPDATE', [req.params.id]);
      const current = rows[0];
      if (!current) throw new HttpError(404, 'Pendaftaran wajah tidak ditemukan.');
      if (current.user_id === req.session!.userId) throw new HttpError(403, 'Anda tidak dapat menyetujui pendaftaran wajah Anda sendiri.');
      if (current.status !== 'MENUNGGU') throw new HttpError(409, 'Pendaftaran ini sudah diputuskan.');
      await lockKey(tx, `face-enroll:${current.employee_id}`);
      const now = new Date().toISOString();
      let removed: string[] = [];
      if (decision === 'SETUJUI') {
        // Wajah AKTIF lama diganti: embedding & fotonya dihapus (minimisasi data).
        const { rows: old } = await tx.query<{ photo_storage_keys: string[] }>(
          "SELECT photo_storage_keys FROM hck_face_enrollments WHERE employee_id = $1 AND status = 'AKTIF' FOR UPDATE",
          [current.employee_id]
        );
        removed = old.flatMap((row) => row.photo_storage_keys || []);
        await tx.query(
          `UPDATE hck_face_enrollments SET status = 'DIGANTI', embeddings_enc = NULL, photo_storage_keys = '[]'::jsonb, updated_at = $2
           WHERE employee_id = $1 AND status = 'AKTIF'`,
          [current.employee_id, now]
        );
        await tx.query(
          `UPDATE hck_face_enrollments SET status = 'AKTIF', decided_by_user_id = $2, decided_by_name = $3, decided_at = $4, updated_at = $4 WHERE id = $1`,
          [current.id, req.session!.userId, req.session!.name, now]
        );
      } else {
        removed = current.photo_storage_keys || [];
        await tx.query(
          `UPDATE hck_face_enrollments SET status = 'DITOLAK', embeddings_enc = NULL, photo_storage_keys = '[]'::jsonb, rejection_reason = $5,
             decided_by_user_id = $2, decided_by_name = $3, decided_at = $4, updated_at = $4 WHERE id = $1`,
          [current.id, req.session!.userId, req.session!.name, now, reason]
        );
      }
      await insertNotifications(tx, [{
        userId: current.user_id,
        title: decision === 'SETUJUI' ? 'Wajah Disetujui' : 'Pendaftaran Wajah Ditolak',
        message: decision === 'SETUJUI' ? 'Wajah Anda sudah aktif untuk absensi.' : `Pendaftaran wajah ditolak. Alasan: ${reason}. Silakan daftar ulang.`,
        category: 'SISTEM',
        link: '/pegawai/absensi',
        createdAt: now,
      }]);
      await insertAudit(tx, auditFor(req, {
        action: decision === 'SETUJUI' ? 'FACE_ENROLL_APPROVED' : 'FACE_ENROLL_REJECTED',
        entity: 'FaceEnrollment',
        entityId: current.id,
        afterData: { employeeId: current.employee_id, reason: decision === 'TOLAK' ? reason : undefined },
      }));
      return { removedPhotos: removed, status: decision === 'SETUJUI' ? 'AKTIF' : 'DITOLAK' };
    });
    await deleteFiles(removedPhotos);
    res.json({ id: req.params.id, status });
  }));

  router.delete('/admin/face/enrollments/:id', ...manager, handle(async (req, res) => {
    const keys = await runSqlWrite(async (tx) => {
      const { rows } = await tx.query<{ employee_id: string; photo_storage_keys: string[] }>(
        'DELETE FROM hck_face_enrollments WHERE id = $1 RETURNING employee_id, photo_storage_keys',
        [req.params.id]
      );
      if (!rows[0]) throw new HttpError(404, 'Pendaftaran wajah tidak ditemukan.');
      await insertAudit(tx, auditFor(req, { action: 'FACE_DATA_DELETED', entity: 'FaceEnrollment', entityId: req.params.id, afterData: { employeeId: rows[0].employee_id } }));
      return rows[0].photo_storage_keys || [];
    });
    await deleteFiles(keys);
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- Admin: absen manual menunggu persetujuan
  router.get('/admin/attendance/manual-reviews', ...manager, handle(async (_req, res) => {
    const data = await runSqlRead(async (db) => {
      const names = await employeeNames(db);
      const records = await selectRows(db, 'hck_employee_attendance', {
        where: "check_in_verification->'review'->>'status' = 'MENUNGGU' OR check_out_verification->'review'->>'status' = 'MENUNGGU'",
        orderBy: 'attendance_date DESC',
        limit: 200,
      });
      return records.map((record) => ({ ...toSafeAttendance(record), employeeName: names.get(record.employeeId)?.name, employeePosition: names.get(record.employeeId)?.position }));
    });
    res.json({ records: data });
  }));

  router.put('/admin/attendance/:id/review', ...manager, handle(async (req, res) => {
    const phase = req.body?.phase;
    const decision = req.body?.decision;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (phase !== 'CHECK_IN' && phase !== 'CHECK_OUT') throw new HttpError(400, 'Tahap harus CHECK_IN atau CHECK_OUT.');
    if (decision !== 'SETUJUI' && decision !== 'TOLAK') throw new HttpError(400, 'Keputusan harus SETUJUI atau TOLAK.');
    if (decision === 'TOLAK' && (reason.length < 5 || reason.length > 500)) throw new HttpError(400, 'Alasan penolakan wajib diisi (5–500 karakter).');
    const record = await runSqlWrite(async (tx) => {
      const [current] = await selectRows(tx, 'hck_employee_attendance', { where: 'id = $1', params: [req.params.id], forUpdate: true });
      if (!current) throw new HttpError(404, 'Data absensi tidak ditemukan.');
      const employee = await findEmployeeById(tx, current.employeeId);
      if (employee?.userId === req.session!.userId) throw new HttpError(403, 'Anda tidak dapat meninjau absensi Anda sendiri.');
      const field = phase === 'CHECK_IN' ? 'checkInVerification' : 'checkOutVerification';
      const verification = current[field];
      if (!verification || verification.method !== 'MANUAL' || verification.review?.status !== 'MENUNGGU') {
        throw new HttpError(409, 'Absen ini tidak sedang menunggu persetujuan.');
      }
      const now = new Date().toISOString();
      const next: EmployeeAttendance = {
        ...current,
        [field]: {
          ...verification,
          review: { status: decision === 'SETUJUI' ? 'DISETUJUI' : 'DITOLAK', decidedByName: req.session!.name, decidedAt: now, ...(decision === 'TOLAK' ? { reason } : {}) },
        },
        // Absen masuk manual ditolak → hari itu dianggap tidak masuk.
        ...(phase === 'CHECK_IN' && decision === 'TOLAK' ? { status: 'DITOLAK' as const } : {}),
        updatedAt: now,
      };
      await writeRow(tx, 'hck_employee_attendance', next);
      if (employee) {
        await insertNotifications(tx, [{
          userId: employee.userId,
          title: decision === 'SETUJUI' ? 'Absen Manual Disetujui' : 'Absen Manual Ditolak',
          message: `${phase === 'CHECK_IN' ? 'Absen masuk' : 'Absen pulang'} tanggal ${current.date} ${decision === 'SETUJUI' ? 'disetujui' : `ditolak. Alasan: ${reason}`}.`,
          category: 'SISTEM',
          link: '/pegawai/absensi',
          createdAt: now,
        }]);
      }
      await insertAudit(tx, auditFor(req, {
        action: decision === 'SETUJUI' ? 'ATTENDANCE_MANUAL_APPROVED' : 'ATTENDANCE_MANUAL_REJECTED',
        entity: 'EmployeeAttendance',
        entityId: current.id,
        beforeData: { status: current.status },
        afterData: { phase, status: next.status, reason: decision === 'TOLAK' ? reason : undefined },
      }));
      return next;
    });
    res.json({ record: toSafeAttendance(record) });
  }));

  // ---------------------------------------------------------------- Foto absensi: pemilik atau pengelola pegawai
  router.get('/attendance/:attendanceId/photo/:phase', requireAuth, deps.elevateFor('manage_employees'), handle(async (req, res) => {
    const phase = req.params.phase;
    if (phase !== 'masuk' && phase !== 'pulang') throw new HttpError(404, 'Foto tidak ditemukan.');
    const { record, ownerUserId } = await runSqlRead(async (db) => {
      const [found] = await selectRows(db, 'hck_employee_attendance', { where: 'id = $1', params: [req.params.attendanceId] });
      const employee = found ? await findEmployeeById(db, found.employeeId) : null;
      return { record: found, ownerUserId: employee?.userId };
    });
    if (!record || (req.session!.role !== 'ADMIN' && ownerUserId !== req.session!.userId)) throw new HttpError(404, 'Foto tidak ditemukan.');
    const verification = phase === 'masuk' ? record.checkInVerification : record.checkOutVerification;
    await servePhoto(res, verification?.photoStorageKey, 'Foto absensi');
  }));

}
