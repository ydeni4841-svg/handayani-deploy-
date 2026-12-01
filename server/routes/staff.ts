import type { RequestHandler, Router } from 'express';
import { raiseSecurityAlert } from '../security-alerts.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { toSafeUser } from '../presenters.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { findUserById, hasConflictingAccount, insertAudit, lockUserById } from '../repositories/accounts.ts';
import { insertNotifications } from '../repositories/crm.ts';
import { requestEmailChange } from './auth-verification.ts';
import { deleteChallenge, emailChangeChallengeId } from '../auth-challenges.ts';
import { selectRows, writeRow } from '../neon-store.ts';
import { runSqlRead, runSqlWrite } from './sql-runner.ts';
import { parseOptionalNumber } from './shared.ts';
import {
  SALES_TARGET_MAX_UNITS,
  currentSalesPeriod,
  effectiveSalesTarget,
  formatSalesPeriod,
  isValidSalesPeriod,
  roundCurrency,
  salesAchievementPct,
  salesInPeriod,
  salesTargetId,
} from '../../src/shared/domain.ts';
import { sanitizePermissions } from '../../src/shared/permissions.ts';
import type { Employee, SalesTarget } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Tahap 5a migrasi SQL — data pegawai (target, jabatan, izin khusus) dan foto profil akun sendiri.
 * Juga helper audit SQL untuk endpoint baca yang mencatat aktivitas (unduh dokumen, backup).
 */

export interface StaffRouteDeps {
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
}

/** Catat satu entri audit langsung di SQL (dipakai endpoint baca yang perlu jejak audit). */
export function recordAuditSql(req: AuthedRequest, input: Parameters<typeof auditFor>[1]): Promise<unknown> {
  return runSqlWrite(async (tx) => ({ audit: await insertAudit(tx, auditFor(req, input)) }));
}

const MAX_COMMISSION_RATE_PERCENT = 50;
const LOGIN_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SELF_EDIT_ERROR = 'Anda tidak dapat mengubah data kepegawaian, komisi, atau target diri sendiri. Minta Admin untuk mengubahnya.';

/** Audit SEC-004: pegawai yang bertindak sebagai Admin lewat delegasi izin tidak boleh mengubah data dirinya sendiri. */
function assertNotDelegatedSelfEdit(req: AuthedRequest, targetUserIds: Array<string | undefined>): void {
  if (req.session?.delegatedFrom && targetUserIds.includes(req.session.userId)) throw new HttpError(403, SELF_EDIT_ERROR);
}

export function registerStaffRoutes(router: Router, deps: StaffRouteDeps): void {
  const lockEmployee = async (tx: Parameters<Parameters<typeof runSqlWrite>[0]>[0], id: string): Promise<Employee> => {
    const [employee] = await selectRows(tx, 'hck_employees', { where: 'id = $1', params: [id], forUpdate: true });
    if (!employee) throw new HttpError(404, 'Pegawai tidak ditemukan.');
    return employee;
  };

  // ---------------------------------------------------------------- Email login pegawai (oleh Admin)
  /**
   * Kontrak: PUT /api/admin/employees/:id/login-email { email }
   *   200 { user, emailChangePending: true, emailHint, expiresInMinutes } — kode dikirim ke email BARU;
   *       email lama tetap berlaku sampai pegawai memasukkan kode di Profil miliknya.
   *       Mengirim email yang sama dengan permintaan yang masih menunggu = kirim ulang kode.
   *   400 email tidak valid / sama dengan email saat ini · 403 bukan Admin asli (delegasi ditolak)
   *   404 pegawai/akun tidak ada · 409 email dipakai akun lain · 429 terlalu sering · 502/503 email gagal/tidak dikonfigurasi
   * DELETE /api/admin/employees/:id/login-email → batalkan permintaan yang menunggu.
   */
  const assertRealAdmin = (req: AuthedRequest) => {
    // Sama dengan email konsumen (SEC-003): email = identitas login & pemulihan password → hanya Admin asli.
    if (req.session?.role !== 'ADMIN' || req.session.delegatedFrom) {
      throw new HttpError(403, 'Email login pegawai hanya dapat diubah oleh Admin.');
    }
  };

  router.put('/admin/employees/:id/login-email', requireAuth, requireRole(['ADMIN']), handle(async (req: AuthedRequest, res) => {
    assertRealAdmin(req);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!LOGIN_EMAIL_PATTERN.test(email) || email.length > 254) throw new HttpError(400, 'Alamat email tidak valid.');
    const changed = await runSqlWrite(async (tx) => {
      const employee = await lockEmployee(tx, req.params.id);
      if (!employee.userId) throw new HttpError(404, 'Pegawai ini belum memiliki akun login.');
      const user = await lockUserById(tx, employee.userId);
      if (!user || user.role !== 'PEGAWAI') throw new HttpError(404, 'Akun pegawai tidak ditemukan.');
      if (email === user.email.toLowerCase()) throw new HttpError(400, 'Email baru sama dengan email login saat ini.');
      if (await hasConflictingAccount(tx, { email, excludeUserId: user.id })) throw new HttpError(409, 'Email sudah digunakan akun lain.');
      const now = new Date().toISOString();
      await tx.query('UPDATE hck_users SET pending_email = $2, updated_at = $3 WHERE id = $1', [user.id, email, now]);
      await insertNotifications(tx, [{
        userId: user.id,
        title: 'Email login Anda akan diganti',
        message: `Admin meminta mengganti email login Anda menjadi ${email}. Masukkan kode yang dikirim ke alamat itu di menu Profil. Sampai saat itu, tetap masuk dengan ${user.email}.`,
        category: 'SISTEM',
        link: '/pegawai/dashboard',
        createdAt: now,
      }]);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'REQUEST_EMPLOYEE_EMAIL_CHANGE',
        entity: 'UserAccount',
        entityId: user.id,
        beforeData: { email: user.email, pendingEmail: user.pendingEmail ?? null },
        afterData: { pendingEmail: email },
      }));
      return { user, audit };
    });
    // Kode dikirim setelah commit (sama seperti ganti email sendiri / email konsumen oleh Admin).
    const emailChange = await requestEmailChange({ id: changed.user.id, email: changed.user.email }, email);
    const user = await runSqlRead((db) => findUserById(db, changed.user.id));
    res.json({ user: user ? toSafeUser(user) : null, emailChangePending: true, ...emailChange });
  }));

  router.delete('/admin/employees/:id/login-email', requireAuth, requireRole(['ADMIN']), handle(async (req: AuthedRequest, res) => {
    assertRealAdmin(req);
    const userId = await runSqlWrite(async (tx) => {
      const employee = await lockEmployee(tx, req.params.id);
      if (!employee.userId) throw new HttpError(404, 'Pegawai ini belum memiliki akun login.');
      const user = await lockUserById(tx, employee.userId);
      if (!user) throw new HttpError(404, 'Akun pegawai tidak ditemukan.');
      if (!user.pendingEmail) return user.id;
      await tx.query('UPDATE hck_users SET pending_email = NULL, updated_at = $2 WHERE id = $1', [user.id, new Date().toISOString()]);
      await insertAudit(tx, auditFor(req, {
        action: 'CANCEL_EMPLOYEE_EMAIL_CHANGE', entity: 'UserAccount', entityId: user.id, beforeData: { pendingEmail: user.pendingEmail },
      }));
      return user.id;
    });
    await deleteChallenge(emailChangeChallengeId(userId));
    const user = await runSqlRead((db) => findUserById(db, userId));
    res.json({ user: user ? toSafeUser(user) : null });
  }));

  // Hak akses khusus per pegawai. permissions = null mengembalikan pegawai ke hak akses default role PEGAWAI.
  router.put('/admin/employees/:id/permissions', requireAuth, requireRole(['ADMIN']), handle(async (req, res) => {
    const raw = req.body?.permissions;
    const permissions = raw === null ? null : sanitizePermissions('PEGAWAI', raw);
    const result = await runSqlWrite(async (tx) => {
      const employee = await lockEmployee(tx, req.params.id);
      if (raw !== null && !permissions) throw new HttpError(400, 'Daftar hak akses tidak valid.');
      const { permissions: previous, ...rest } = employee;
      const updated: Employee = { ...rest, ...(permissions ? { permissions } : {}), updatedAt: new Date().toISOString() };
      await writeRow(tx, 'hck_employees', updated);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_EMPLOYEE_PERMISSIONS',
        entity: 'Employee',
        entityId: employee.id,
        beforeData: { permissions: previous ?? null },
        afterData: { permissions },
      }));
      return { employee: updated, audit };
    });
    raiseSecurityAlert({
      kind: 'PERMISSIONS_CHANGED',
      title: 'Hak akses pegawai diubah',
      message: `${req.session!.name} mengubah hak akses khusus pegawai ${result.employee.name}${permissions ? ` menjadi: ${permissions.join(', ') || '(tanpa izin)'}` : ' kembali ke default role PEGAWAI'}.`,
      excludeUserId: req.session!.userId,
    });
    res.json({ employee: result.employee });
  }));

  router.put('/admin/employees/:id', requireAuth, ...deps.requireAdminPermission('manage_employees'), handle(async (req, res) => {
    const { position, phone, targetMonthlyUnits, targetMonthlyRevenue, commissionRatePercent } = (req.body || {}) as Record<string, unknown>;
    const units = parseOptionalNumber(targetMonthlyUnits, 0, 10_000);
    const revenue = parseOptionalNumber(targetMonthlyRevenue, 0, 1_000_000_000_000_000);
    // Batas komisi sama dengan saat pembuatan akun (createUserAccountSchema: maks. 50%).
    const rate = parseOptionalNumber(commissionRatePercent, 0, MAX_COMMISSION_RATE_PERCENT);
    const result = await runSqlWrite(async (tx) => {
      const employee = await lockEmployee(tx, req.params.id);
      assertNotDelegatedSelfEdit(req, [employee.userId]);
      if (units === null || revenue === null || rate === null) {
        throw new HttpError(400, `Target unit/omzet harus angka ≥ 0 dan persentase komisi 0–${MAX_COMMISSION_RATE_PERCENT}.`);
      }
      const updated: Employee = {
        ...employee,
        ...(position ? { position: String(position).slice(0, 80) } : {}),
        ...(phone !== undefined ? { phone: String(phone).slice(0, 32) } : {}),
        ...(units !== undefined ? { targetMonthlyUnits: Math.floor(units) } : {}),
        ...(revenue !== undefined ? { targetMonthlyRevenue: roundCurrency(revenue) } : {}),
        ...(rate !== undefined ? { commissionRatePercent: rate } : {}),
        updatedAt: new Date().toISOString(),
      };
      await writeRow(tx, 'hck_employees', updated);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_EMPLOYEE',
        entity: 'Employee',
        entityId: employee.id,
        beforeData: { position: employee.position, targetMonthlyUnits: employee.targetMonthlyUnits, commissionRatePercent: employee.commissionRatePercent },
        afterData: { position: updated.position, targetMonthlyUnits: updated.targetMonthlyUnits, commissionRatePercent: updated.commissionRatePercent },
      }));
      return { employee: updated, audit };
    });
    res.json({ employee: result.employee });
  }));

  // ---------------------------------------------------------------- Target penjualan bulanan (unit)
  /** Target & capaian semua pegawai aktif untuk satu bulan. */
  const salesTargetReport = async (db: SqlExecutor, period: string) => {
    const employees = (await selectRows(db, 'hck_employees', { orderBy: 'name ASC' })).filter((employee) => employee.isActive);
    const targets = await selectRows(db, 'hck_sales_targets', { where: 'period <= $1', params: [period] });
    const sales = await selectRows(db, 'hck_sales', { where: "status <> 'DIBATALKAN' AND LEFT(sale_date, 7) = $1", params: [period] });
    return employees.map((employee) => {
      const target = effectiveSalesTarget(targets, employee, period);
      const achievedUnits = salesInPeriod(sales, employee.id, period).length;
      return {
        employeeId: employee.id,
        name: employee.name,
        position: employee.position,
        targetUnits: target.targetUnits,
        source: target.source,
        fromPeriod: target.fromPeriod,
        achievedUnits,
        achievementPct: salesAchievementPct(achievedUnits, target.targetUnits),
      };
    });
  };

  router.get('/admin/sales-targets', requireAuth, ...deps.requireAdminPermission('manage_employees'), handle(async (req, res) => {
    const period = typeof req.query.period === 'string' && req.query.period ? req.query.period : currentSalesPeriod();
    if (!isValidSalesPeriod(period)) throw new HttpError(400, 'Bulan target harus berformat YYYY-MM.');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ period, currentPeriod: currentSalesPeriod(), rows: await runSqlRead((db) => salesTargetReport(db, period)) });
  }));

  router.put('/admin/sales-targets', requireAuth, ...deps.requireAdminPermission('manage_employees'), handle(async (req, res) => {
    const { period, targets } = (req.body || {}) as { period?: unknown; targets?: unknown };
    if (!isValidSalesPeriod(period)) throw new HttpError(400, 'Bulan target harus berformat YYYY-MM.');
    if (!Array.isArray(targets) || targets.length === 0 || targets.length > 500) throw new HttpError(400, 'Daftar target pegawai wajib diisi.');
    const entries = new Map<string, number>();
    for (const raw of targets as Array<Record<string, unknown>>) {
      const employeeId = typeof raw?.employeeId === 'string' ? raw.employeeId : '';
      const units = Number(raw?.targetUnits);
      if (!employeeId) throw new HttpError(400, 'Pegawai pada daftar target tidak valid.');
      if (!Number.isInteger(units) || units < 0 || units > SALES_TARGET_MAX_UNITS) {
        throw new HttpError(400, `Target unit harus bilangan bulat 0–${SALES_TARGET_MAX_UNITS.toLocaleString('id-ID')}.`);
      }
      if (entries.has(employeeId)) throw new HttpError(400, 'Pegawai yang sama muncul lebih dari sekali.');
      entries.set(employeeId, units);
    }

    await runSqlWrite(async (tx) => {
      const ids = [...entries.keys()];
      const employees = await selectRows(tx, 'hck_employees', { where: 'id = ANY($1::text[])', params: [ids] });
      if (employees.length !== ids.length) throw new HttpError(400, 'Ada pegawai yang tidak ditemukan.');
      // Pegawai delegasi tidak boleh menetapkan target untuk dirinya sendiri; baris dirinya (bila ikut terkirim
      // dari tabel) hanya diterima bila nilainya tidak berubah.
      if (req.session!.delegatedFrom) {
        const own = employees.find((entry) => entry.userId === req.session!.userId);
        if (own) {
          const current = effectiveSalesTarget(await selectRows(tx, 'hck_sales_targets', { where: 'employee_id = $1 AND period <= $2', params: [own.id, period] }), own, period);
          if (entries.get(own.id) !== current.targetUnits) throw new HttpError(403, SELF_EDIT_ERROR);
          entries.delete(own.id);
        }
      }
      const existing = await selectRows(tx, 'hck_sales_targets', { where: 'period = $1 AND employee_id = ANY($2::text[])', params: [period, ids], forUpdate: true });
      const now = new Date().toISOString();
      const changes: Array<{ employeeId: string; before: number | null; after: number }> = [];
      for (const [employeeId, targetUnits] of entries) {
        const previous = existing.find((entry) => entry.employeeId === employeeId);
        if (previous && previous.targetUnits === targetUnits) continue;
        const row: SalesTarget = {
          id: salesTargetId(employeeId, period),
          employeeId,
          period,
          targetUnits,
          updatedByUserId: req.session!.userId,
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
        };
        await writeRow(tx, 'hck_sales_targets', row);
        changes.push({ employeeId, before: previous?.targetUnits ?? null, after: targetUnits });
      }
      if (changes.length > 0) {
        await insertAudit(tx, auditFor(req, {
          action: 'UPDATE_SALES_TARGETS',
          entity: 'SalesTarget',
          entityId: period,
          beforeData: { period, targets: changes.map(({ employeeId, before }) => ({ employeeId, targetUnits: before })) },
          afterData: { period, label: formatSalesPeriod(period), targets: changes.map(({ employeeId, after }) => ({ employeeId, targetUnits: after })) },
        }));
      }
      return { audit: null };
    });
    res.json({ period, rows: await runSqlRead((db) => salesTargetReport(db, period)) });
  }));

  // ---------------------------------------------------------------- Foto profil akun sendiri (Admin & Pegawai)
  router.post('/profile/photo', requireAuth, requireRole(['ADMIN', 'PEGAWAI']), handle(async (req, res) => {
    const { originalName, mimeType, base64Data } = (req.body || {}) as Record<string, unknown>;
    if (typeof originalName !== 'string' || typeof mimeType !== 'string' || typeof base64Data !== 'string') {
      throw new HttpError(400, 'Pilih foto profil JPG atau PNG terlebih dahulu.');
    }
    // Cek akun sebelum menyimpan berkas, agar tidak ada berkas yatim untuk akun yang tidak ada.
    if (!await runSqlRead((db) => findUserById(db, req.session!.userId))) throw new HttpError(404, 'Akun pengguna tidak ditemukan.');
    let saved: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>>;
    try {
      saved = await storageAdapter.savePrivateFile({ folder: 'profile-photos', originalName, mimeType, base64Data, maxBytes: 3 * 1024 * 1024 });
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Gagal mengunggah foto profil.');
    }
    const result = await runSqlWrite(async (tx) => {
      const user = await lockUserById(tx, req.session!.userId);
      if (!user) throw new HttpError(404, 'Akun pengguna tidak ditemukan.');
      const now = new Date().toISOString();
      await tx.query('UPDATE hck_users SET profile_photo_storage_key = $2, updated_at = $3 WHERE id = $1', [user.id, saved.storageKey, now]);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_PROFILE_PHOTO',
        entity: 'UserAccount',
        entityId: user.id,
        afterData: { mimeType: saved.mimeType, sizeBytes: saved.sizeBytes },
      }));
      return { user: { ...user, profilePhotoStorageKey: saved.storageKey, updatedAt: now }, audit };
    });
    res.json({ user: toSafeUser(result.user) });
  }));
}
