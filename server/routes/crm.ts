import type { RequestHandler, Router } from 'express';
import { dbStore, makeId } from '../store.ts';
import {
  consumePublicRateLimit,
  getClientIp,
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { dispatchWhatsappMessage } from '../whatsapp.ts';
import { getProfilePhotoUrl } from '../presenters.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { requestEmailChange } from './auth-verification.ts';
import { findEmployeeById, findEmployeeByUserId, findUserById, insertAudit, insertCustomer } from '../repositories/accounts.ts';
import {
  findActiveCustomerByUserId,
  findCustomerById,
  findDuplicateCustomer,
  hasPendingSurvey,
  insertLead,
  insertLeadActivity,
  insertNotifications,
  insertSurvey,
  listCustomersForViewer,
  listLeadActivities,
  listLeadsForViewer,
  excludeLeadsWithAccounts,
  lockCustomerById,
  lockLeadById,
  lockSurveyById,
  stakeholderUserIds,
  updateCustomer,
  updateSurvey,
  type CustomerPatch,
  type NotificationDraft,
} from '../repositories/crm.ts';
import { mapApplicationRow, mapSurveyRow, selectRows } from '../neon-store.ts';
import { canEmployeeAccessCustomerDetail, isEligiblePj } from '../../src/shared/domain.ts';
import { createCustomerSchema, createLeadSchema, createSurveyScheduleSchema, updateCustomerSchema } from '../../src/shared/validation.ts';
import { NIK_ERROR, nikError, normalizePhoneStrict } from '../../src/shared/identityNumbers.ts';
import type { Customer, Lead, LeadActivity, LeadStatus, Survey } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Tahap 2 migrasi SQL — konsumen, prospek, survei.
 * Sumber kebenaran: hck_customers, hck_leads, hck_lead_activities, hck_surveys, hck_notifications
 * (plus update hck_applications / hck_application_histories saat Marketing PJ konsumen dipindah).
 * Kontrak API (path, payload, status code, bentuk respons) tidak berubah.
 */

export const LEAD_STATUSES: readonly LeadStatus[] = [
  'LEAD_BARU', 'SUDAH_DIHUBUNGI', 'TERTARIK', 'JADWAL_SURVEI', 'NEGOSIASI', 'PENGAJUAN', 'BERHASIL_CLOSING', 'TIDAK_BERHASIL',
];
/** Tahap akhir pengajuan: Marketing PJ-nya tidak ikut dipindahkan. */
const FINAL_APPLICATION_STAGES = ['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'];

export interface CrmRouteDeps {
  elevateFor: (...permissions: string[]) => RequestHandler;
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
  requirePegawaiPermission: (permission: string) => RequestHandler;
  isValidSchedule: (value: string) => boolean;
  parseOptionalNumber: (value: unknown, min: number, max: number) => number | undefined | null;
}

async function surveyNotifications(
  db: SqlExecutor,
  survey: Pick<Survey, 'customerId' | 'employeeId'>,
  title: string,
  message: string,
  link: string,
  createdAt: string,
  excludeUserId?: string
): Promise<NotificationDraft[]> {
  const recipients = await stakeholderUserIds(db, { customerId: survey.customerId, employeeId: survey.employeeId, excludeUserId });
  return recipients.map((userId) => ({ userId, title, message, category: 'SURVEI' as const, link, createdAt }));
}

export function registerCrmRoutes(router: Router, deps: CrmRouteDeps): void {
  const viewerEmployeeId = async (db: SqlExecutor, req: AuthedRequest) => (await findEmployeeByUserId(db, req.session!.userId))?.id;

  // ================= PROSPEK PUBLIK =================
  router.post('/public/leads', handle(async (req, res) => {
    const leadRate = await consumePublicRateLimit(`public-lead:${getClientIp(req)}`, 10, 15 * 60_000);
    if (!leadRate.allowed) {
      res.setHeader('Retry-After', String(leadRate.retryAfterSec || 900));
      throw new HttpError(429, 'Terlalu banyak permintaan dari jaringan ini. Silakan coba lagi nanti.');
    }
    const parsed = createLeadSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data tidak valid');

    const lead = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const defaultProject = parsed.data.projectId
          ? null
          : (await tx.query('SELECT id FROM hck_projects ORDER BY created_at ASC LIMIT 1')).rows[0]?.id;
        const now = new Date().toISOString();
        const created: Lead = {
          id: makeId('lead'),
          projectId: parsed.data.projectId || defaultProject || undefined,
          houseTypeId: parsed.data.houseTypeId || undefined,
          name: parsed.data.name,
          phone: parsed.data.phone,
          email: parsed.data.email || '',
          message: parsed.data.message || '',
          source: parsed.data.source,
          status: 'LEAD_BARU',
          createdAt: now,
          updatedAt: now,
        };
        await insertLead(tx, created);
        const audit = await insertAudit(tx, {
          actorUserId: 'PUBLIC',
          actorName: parsed.data.name,
          actorRole: 'PUBLIC',
          action: 'CREATE_PUBLIC_LEAD',
          entity: 'Lead',
          entityId: created.id,
          ipAddress: getClientIp(req),
          afterData: { name: created.name, source: created.source },
        });
        return { created, audit };
      });
      return result.created;
    });
    res.status(201).json({ lead });
  }));

  // ================= PORTAL KONSUMEN =================
  router.put('/konsumen/profile', requireAuth, requireRole(['KONSUMEN', 'ADMIN']), handle(async (req, res) => {
    const { name, nik, phone, address, occupation, monthlyIncome, familyInfo, employmentType, maritalStatus } =
      (req.body || {}) as Record<string, unknown>;
    const income = deps.parseOptionalNumber(monthlyIncome, 0, 1_000_000_000_000);
    if (income === null) throw new HttpError(400, 'Penghasilan bulanan harus berupa angka 0 atau lebih.');

    const customer = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const current = await findActiveCustomerByUserId(tx, req.session!.userId);
        if (!current) throw new HttpError(404, 'Profil konsumen tidak ditemukan.');
        const locked = (await lockCustomerById(tx, current.id))!;
        const patch: CustomerPatch = {};
        if (typeof name === 'string' && name.trim().length >= 2) patch.name = name.trim().slice(0, 120);
        if (nik !== undefined) {
          const cleanNik = String(nik).trim();
          if (cleanNik !== '' && nikError(cleanNik)) throw new HttpError(400, NIK_ERROR);
          patch.nik = cleanNik;
        }
        if (typeof phone === 'string' && phone.trim() !== '') {
          const normalized = normalizePhoneStrict(phone);
          if (!normalized.ok) throw new HttpError(400, normalized.error);
          patch.phone = normalized.value;
        }
        if (address !== undefined) patch.address = String(address).trim().slice(0, 300);
        if (occupation !== undefined) patch.occupation = String(occupation).trim().slice(0, 120);
        if (income !== undefined) patch.monthlyIncome = income;
        if (familyInfo !== undefined) patch.familyInfo = String(familyInfo).trim().slice(0, 500);
        if (employmentType === 'KARYAWAN_PNS' || employmentType === 'WIRASWASTA') patch.employmentType = employmentType;
        if (maritalStatus === 'MENIKAH' || maritalStatus === 'BELUM_MENIKAH_CERAI') patch.maritalStatus = maritalStatus;
        await updateCustomer(tx, locked.id, patch, new Date().toISOString());
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'UPDATE_CUSTOMER_SELF_PROFILE',
          entity: 'Customer',
          entityId: locked.id,
          beforeData: { name: locked.name, phone: locked.phone },
          afterData: { name: patch.name ?? locked.name, phone: patch.phone ?? locked.phone },
        }));
        return { id: locked.id, audit };
      });
      return findCustomerById(ctx.db, result.id);
    });
    res.json({ customer });
  }));

  router.post('/konsumen/surveys', requireAuth, requireRole(['KONSUMEN']), handle(async (req, res) => {
    const parsed = createSurveyScheduleSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Jadwal survei tidak valid.');
    if (!deps.isValidSchedule(parsed.data.scheduledAt)) throw new HttpError(400, 'Tanggal dan waktu survei tidak valid.');

    const survey = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const found = await findActiveCustomerByUserId(tx, req.session!.userId);
        if (!found) throw new HttpError(404, 'Profil konsumen tidak ditemukan.');
        // Kunci baris konsumen: dua permintaan survei bersamaan tidak boleh sama-sama lolos.
        const customer = (await lockCustomerById(tx, found.id))!;
        const employee = await findEmployeeById(tx, customer.employeeId);
        if (!employee?.isActive) throw new HttpError(409, 'Marketing PJ tidak tersedia untuk menerima jadwal survei.');
        if (await hasPendingSurvey(tx, customer.id)) throw new HttpError(409, 'Masih ada jadwal survei yang menunggu konfirmasi.');

        const now = new Date().toISOString();
        const created: Survey = {
          id: makeId('srv'),
          customerId: customer.id,
          employeeId: employee.id,
          scheduledAt: parsed.data.scheduledAt,
          locationNote: parsed.data.locationNote,
          customerNote: parsed.data.customerNote,
          status: 'MENUNGGU_PEGAWAI',
          resultNote: '',
          createdAt: now,
          updatedAt: now,
        };
        await insertSurvey(tx, created);
        await updateCustomer(tx, customer.id, { leadStatus: 'JADWAL_SURVEI' }, now);
        const notificationIds = await insertNotifications(tx, [
          ...(await surveyNotifications(
            tx,
            created,
            'Permintaan Jadwal Survei',
            `${customer.name} mengajukan survei ${created.scheduledAt} di ${created.locationNote}.${created.customerNote ? ` Catatan: ${created.customerNote}` : ''}`,
            '/pegawai/dashboard',
            now,
            req.session!.userId
          )),
          {
            userId: req.session!.userId,
            title: 'Permintaan Jadwal Survei Terkirim',
            message: 'Marketing PJ telah menerima permintaan jadwal survei Anda.',
            category: 'SURVEI',
            link: '/konsumen/progres',
            createdAt: now,
          },
        ]);
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'CREATE_SURVEY_REQUEST',
          entity: 'Survey',
          entityId: created.id,
          afterData: { scheduledAt: created.scheduledAt, locationNote: created.locationNote, customerNote: created.customerNote },
        }));
        return { created, customerId: customer.id, notificationIds, audit };
      });
      return result.created;
    });
    res.status(201).json({ survey });
  }));

  router.put('/konsumen/surveys/:id/respond', requireAuth, requireRole(['KONSUMEN']), handle(async (req, res) => {
    const accepted = (req.body || {}).accepted;
    const survey = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const customer = await findActiveCustomerByUserId(tx, req.session!.userId);
        const current = await lockSurveyById(tx, req.params.id);
        if (!customer || !current || current.customerId !== customer.id) throw new HttpError(404, 'Jadwal survei tidak ditemukan.');
        if (current.status !== 'MENUNGGU_KONSUMEN' || !current.recommendedAt || !current.recommendedLocationNote) {
          throw new HttpError(409, 'Jadwal survei tidak sedang menunggu keputusan Anda.');
        }
        if (typeof accepted !== 'boolean') throw new HttpError(400, 'Pilihan menerima atau menolak rekomendasi wajib diisi.');

        const now = new Date().toISOString();
        const scheduledAt = accepted ? current.recommendedAt : current.scheduledAt;
        const locationNote = accepted ? current.recommendedLocationNote : current.locationNote;
        const applicationId = current.applicationId
          ?? (await tx.query('SELECT id FROM hck_applications WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1', [customer.id])).rows[0]?.id
          ?? undefined;
        await updateSurvey(tx, current.id, {
          scheduledAt,
          locationNote,
          decisionNote: accepted ? 'Konsumen menyetujui rekomendasi Marketing PJ.' : 'Konsumen menolak rekomendasi; jadwal awal dipertahankan.',
          status: 'DIJADWALKAN',
          applicationId,
        }, now);
        const notificationIds = await insertNotifications(tx, await surveyNotifications(
          tx,
          current,
          accepted ? 'Rekomendasi Jadwal Disetujui' : 'Rekomendasi Jadwal Ditolak',
          accepted
            ? `Konsumen menyetujui jadwal rekomendasi ${scheduledAt} di ${locationNote}.`
            : `Konsumen menolak rekomendasi. Jadwal survei tetap ${scheduledAt} di ${locationNote}.`,
          '/konsumen/progres',
          now
        ));
        const audit = await insertAudit(tx, auditFor(req, {
          action: accepted ? 'ACCEPT_SURVEY_RECOMMENDATION' : 'REJECT_SURVEY_RECOMMENDATION',
          entity: 'Survey',
          entityId: current.id,
          beforeData: { status: current.status, scheduledAt: current.scheduledAt, locationNote: current.locationNote },
          afterData: { status: 'DIJADWALKAN', scheduledAt, locationNote },
        }));
        return { id: current.id, notificationIds, audit };
      });
      return mapSurveyRow((await ctx.db.query('SELECT * FROM hck_surveys WHERE id = $1', [result.id])).rows[0]);
    });
    res.json({ survey });
  }));

  // ================= KONSUMEN (PEGAWAI / ADMIN) =================
  router.get(
    '/pegawai/customers',
    requireAuth, deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const isAdmin = req.session!.role === 'ADMIN';
      const rows = await dbStore.withSql(async ({ db }) => {
        const employeeId = isAdmin ? null : (await viewerEmployeeId(db, req)) ?? '__none__';
        return listCustomersForViewer(db, employeeId);
      });
      res.json({
        customers: rows.map(({ customer, employeeName, username }) => ({
          id: customer.id,
          name: customer.name,
          employeeId: customer.employeeId,
          employeeName: employeeName || '-',
          leadSource: customer.leadSource,
          leadStatus: customer.leadStatus,
          interestedProductId: customer.interestedProductId || '',
          // Pegawai hanya menerima konsumen miliknya (filter SQL), sehingga semua baris dimiliki penampil.
          isOwnedByMe: true,
          username: username || '',
          phone: customer.phone,
          email: customer.email,
          createdAt: customer.createdAt,
        })),
      });
    })
  );

  router.get(
    '/pegawai/customers/:id',
    requireAuth, deps.elevateFor('manage_customers', 'manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const detail = await dbStore.withSql(async ({ db }) => {
        const customer = await findCustomerById(db, req.params.id);
        if (!customer) throw new HttpError(404, 'Konsumen tidak ditemukan.');
        if (!canEmployeeAccessCustomerDetail(req.session!.role, await viewerEmployeeId(db, req), customer)) {
          throw new HttpError(403, 'Akses ditolak: Anda hanya dapat membuka detail konsumen yang menjadi tanggung jawab Anda.');
        }
        const surveys = (await db.query('SELECT * FROM hck_surveys WHERE customer_id = $1 ORDER BY created_at DESC', [customer.id])).rows.map(mapSurveyRow);
        const applications = (await db.query('SELECT * FROM hck_applications WHERE customer_id = $1 ORDER BY created_at DESC', [customer.id])).rows.map(mapApplicationRow);
        const account = customer.userId ? await findUserById(db, customer.userId) : null;
        const documents = await selectRows(db, 'hck_documents', { where: 'customer_id = $1', params: [customer.id], orderBy: 'created_at DESC' });
        const applicationHistories = applications.length
          ? await selectRows(db, 'hck_application_histories', { where: 'application_id = ANY($1::text[])', params: [applications.map((application) => application.id)], orderBy: 'created_at DESC' })
          : [];
        const sales = await selectRows(db, 'hck_sales', { where: 'customer_id = $1', params: [customer.id], orderBy: 'created_at DESC' });
        return { customer, surveys, applications, account, documents, applicationHistories, sales };
      });
      res.json({
        customer: detail.customer,
        applications: detail.applications,
        documents: detail.documents,
        applicationHistories: detail.applicationHistories,
        surveys: detail.surveys,
        sales: detail.sales,
        username: detail.account?.username || '',
        accountActive: detail.account?.isActive || false,
        profilePhotoUrl: getProfilePhotoUrl(detail.account),
      });
    })
  );

  // Admin / Marketing PJ mengganti foto profil akun konsumen dari halaman Profil Konsumen.
  router.post(
    '/pegawai/customers/:id/photo',
    requireAuth, deps.elevateFor('manage_customers', 'manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const { originalName, mimeType, base64Data } = (req.body || {}) as Record<string, unknown>;
      // Validasi akses dulu (tanpa mengunggah), unggah berkas di luar operasi DB, lalu simpan kuncinya.
      const target = await dbStore.withSql(async ({ db }) => {
        const customer = await findCustomerById(db, req.params.id);
        if (!customer) throw new HttpError(404, 'Konsumen tidak ditemukan.');
        if (!canEmployeeAccessCustomerDetail(req.session!.role, await viewerEmployeeId(db, req), customer)) {
          throw new HttpError(403, 'Akses ditolak: Anda hanya dapat mengubah foto konsumen yang menjadi tanggung jawab Anda.');
        }
        const account = customer.userId ? await findUserById(db, customer.userId) : null;
        if (!account) throw new HttpError(400, 'Konsumen ini belum memiliki akun login.');
        return { customerId: customer.id, userId: account.id };
      });
      if (typeof originalName !== 'string' || typeof mimeType !== 'string' || typeof base64Data !== 'string') {
        throw new HttpError(400, 'Pilih foto profil JPG atau PNG terlebih dahulu.');
      }
      if (!['image/jpeg', 'image/png'].includes(mimeType)) throw new HttpError(400, 'Foto profil harus berformat JPG atau PNG.');
      let saved: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>>;
      try {
        saved = await storageAdapter.savePrivateFile({ folder: 'profile-photos', originalName, mimeType, base64Data, maxBytes: 3 * 1024 * 1024 });
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Gagal mengunggah foto profil.');
      }
      const account = await dbStore.withSql(async (ctx) => {
        await ctx.transaction(async (tx) => {
          await tx.query('UPDATE hck_users SET profile_photo_storage_key = $2, updated_at = $3 WHERE id = $1', [target.userId, saved.storageKey, new Date().toISOString()]);
          return insertAudit(tx, auditFor(req, {
            action: 'UPDATE_CUSTOMER_PHOTO',
            entity: 'Customer',
            entityId: target.customerId,
            afterData: { userId: target.userId, mimeType: saved.mimeType, sizeBytes: saved.sizeBytes },
          }));
        });
        return findUserById(ctx.db, target.userId);
      });
      res.json({ profilePhotoUrl: getProfilePhotoUrl(account) });
    })
  );

  router.post(
    '/pegawai/customers',
    requireAuth, deps.requirePegawaiPermission('create_customer'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const parsed = createCustomerSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data konsumen tidak valid.');
      const customer = await dbStore.withSql(async (ctx) => {
        const result = await ctx.transaction(async (tx) => {
          const ownEmployeeId = await viewerEmployeeId(tx, req);
          if (!ownEmployeeId && req.session!.role === 'PEGAWAI') throw new HttpError(403, 'Profil pegawai tidak valid.');
          const duplicate = await findDuplicateCustomer(tx, { nik: parsed.data.nik, email: parsed.data.email, phone: parsed.data.phone });
          if (duplicate && !req.body.ignoreDuplicateWarning) {
            throw new HttpError(409, `Kemungkinan data duplikat terdeteksi pada ${duplicate.field.toUpperCase()} (milik ${duplicate.existingCustomerName}).`, { duplicate });
          }
          let assignedEmployeeId = ownEmployeeId;
          if (req.session!.role === 'ADMIN' && req.body.employeeId) {
            const chosen = await findEmployeeById(tx, String(req.body.employeeId));
            if (!chosen || !isEligiblePj(chosen)) throw new HttpError(400, 'Marketing PJ yang dipilih tidak valid atau tidak aktif.');
            assignedEmployeeId = chosen.id;
          }
          if (!assignedEmployeeId) throw new HttpError(400, 'Pilih Marketing PJ untuk konsumen ini.');
          const now = new Date().toISOString();
          const created: Customer = {
            id: makeId('cust'),
            employeeId: assignedEmployeeId,
            name: parsed.data.name,
            nik: parsed.data.nik,
            phone: parsed.data.phone,
            email: parsed.data.email || '',
            address: parsed.data.address,
            occupation: parsed.data.occupation,
            employmentType: parsed.data.employmentType,
            maritalStatus: parsed.data.maritalStatus,
            monthlyIncome: parsed.data.monthlyIncome,
            familyInfo: parsed.data.familyInfo,
            leadSource: parsed.data.leadSource,
            interestedProductId: parsed.data.interestedProductId,
            leadStatus: parsed.data.leadStatus,
            notes: parsed.data.notes,
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          };
          await insertCustomer(tx, created);
          const audit = await insertAudit(tx, auditFor(req, {
            action: 'CREATE_CUSTOMER',
            entity: 'Customer',
            entityId: created.id,
            afterData: { name: created.name, employeeId: created.employeeId },
          }));
          return { created, audit };
        });
        return result.created;
      });
      res.status(201).json({ customer });
    })
  );

  router.put(
    '/pegawai/customers/:id',
    requireAuth, deps.elevateFor('manage_customers', 'manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const isAdmin = req.session!.role === 'ADMIN';
      const emailChangeHolder: { value: { userId: string; oldEmail: string; newEmail: string } | null } = { value: null };
      const customer = await dbStore.withSql(async (ctx) => {
        const result = await ctx.transaction(async (tx) => {
          const current = await lockCustomerById(tx, req.params.id);
          if (!current) throw new HttpError(404, 'Konsumen tidak ditemukan.');
          if (!canEmployeeAccessCustomerDetail(req.session!.role, await viewerEmployeeId(tx, req), current)) {
            throw new HttpError(403, 'Akses ditolak: Pegawai tidak dapat mengubah data konsumen milik pegawai lain.');
          }
          const parsed = updateCustomerSchema.safeParse(req.body);
          if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data konsumen tidak valid.');
          const body = parsed.data;
          if (body.email !== undefined && body.email.length === 0 && current.userId) throw new HttpError(400, 'Email akun konsumen wajib diisi.');
          // Audit SEC-003: email konsumen berakun = identitas LOGIN (dipakai lupa password). Hanya Admin asli
          // (bukan pegawai delegasi) yang boleh menggantinya; Marketing PJ tidak, agar akun tidak bisa diambil alih.
          const loginEmailChange = Boolean(current.userId) && body.email !== undefined
            && body.email.trim().toLowerCase() !== (current.email || '').trim().toLowerCase();
          if (loginEmailChange && (req.session!.role !== 'ADMIN' || req.session!.delegatedFrom)) {
            throw new HttpError(403, 'Email login konsumen hanya dapat diubah oleh konsumen sendiri (Profil Saya) atau Admin.');
          }
          if (body.email) {
            const { rows } = await tx.query(
              'SELECT 1 FROM hck_users WHERE lower(email) = $1 AND id IS DISTINCT FROM $2 LIMIT 1',
              [body.email.toLowerCase(), current.userId ?? null]
            );
            if (rows.length > 0) throw new HttpError(409, 'Email sudah digunakan akun lain.');
          }
          const patch: CustomerPatch = {
            // Email login berganti hanya setelah konsumen memverifikasi email baru (audit SEC-013).
            name: body.name, nik: body.nik, phone: body.phone, email: loginEmailChange ? undefined : body.email, address: body.address,
            occupation: body.occupation, employmentType: body.employmentType, maritalStatus: body.maritalStatus,
            monthlyIncome: body.monthlyIncome, familyInfo: body.familyInfo, leadSource: body.leadSource,
            interestedProductId: body.interestedProductId, leadStatus: body.leadStatus, notes: body.notes,
          };
          if (isAdmin && 'employeeId' in (req.body || {})) {
            const nextEmployee = typeof req.body.employeeId === 'string' ? await findEmployeeById(tx, req.body.employeeId) : null;
            if (!nextEmployee || !isEligiblePj(nextEmployee)) throw new HttpError(400, 'Marketing PJ yang dipilih tidak valid atau tidak aktif.');
            patch.employeeId = nextEmployee.id;
          }
          const now = new Date().toISOString();
          await updateCustomer(tx, current.id, patch, now);
          const nextEmployeeId = patch.employeeId ?? current.employeeId;
          const nextName = patch.name ?? current.name;
          const nextEmail = patch.email ?? current.email;

          const applicationIds: string[] = [];
          const historyIds: string[] = [];
          const surveyIds: string[] = [];
          let notificationIds: string[] = [];
          if (nextEmployeeId !== current.employeeId) {
            const apps = await tx.query(
              'UPDATE hck_applications SET employee_id = $2, updated_at = $3 WHERE customer_id = $1 AND NOT (stage = ANY($4::text[])) RETURNING id, stage',
              [current.id, nextEmployeeId, now, FINAL_APPLICATION_STAGES]
            );
            for (const app of apps.rows) {
              const historyId = makeId('hist');
              await tx.query(
                `INSERT INTO hck_application_histories (id, application_id, stage, note, changed_by_user_id, changed_by_name, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [historyId, app.id, app.stage, 'Marketing PJ penanggung jawab diperbarui oleh Admin.', req.session!.userId, req.session!.name, now]
              );
              applicationIds.push(String(app.id));
              historyIds.push(historyId);
            }
            const surveys = await tx.query(
              "UPDATE hck_surveys SET employee_id = $2, updated_at = $3 WHERE customer_id = $1 AND status NOT IN ('DIBATALKAN', 'SELESAI') RETURNING id",
              [current.id, nextEmployeeId, now]
            );
            surveyIds.push(...surveys.rows.map((row) => String(row.id)));
            const assigned = await findEmployeeById(tx, nextEmployeeId);
            if (assigned?.userId) {
              notificationIds = await insertNotifications(tx, [{
                userId: assigned.userId,
                title: 'Konsumen Ditugaskan kepada Anda',
                message: `Konsumen ${nextName} kini menjadi tanggung jawab Anda.`,
                category: 'PENGAJUAN',
                link: '/pegawai/dashboard',
                createdAt: now,
              }]);
            }
          }
          if (current.userId) {
            await tx.query('UPDATE hck_users SET name = $2, email = $3, updated_at = $4 WHERE id = $1', [current.userId, nextName, nextEmail, now]);
            if (loginEmailChange) {
              // Email baru menunggu verifikasi konsumen (kode dikirim setelah commit). Email lama tetap berlaku.
              emailChangeHolder.value = { userId: current.userId, oldEmail: current.email, newEmail: body.email!.trim().toLowerCase() };
              await tx.query('UPDATE hck_users SET pending_email = $2 WHERE id = $1', [current.userId, emailChangeHolder.value.newEmail]);
            }
          }
          const audit = await insertAudit(tx, auditFor(req, {
            action: 'UPDATE_CUSTOMER',
            entity: 'Customer',
            entityId: current.id,
            beforeData: { name: current.name, email: current.email, employeeId: current.employeeId, leadStatus: current.leadStatus },
            afterData: { name: nextName, email: nextEmail, employeeId: nextEmployeeId, leadStatus: patch.leadStatus ?? current.leadStatus, ...(loginEmailChange ? { pendingLoginEmail: body.email } : {}) },
          }));
          return { id: current.id, userId: current.userId, applicationIds, historyIds, surveyIds, notificationIds, audit };
        });
        return findCustomerById(ctx.db, result.id);
      });
      const pendingLoginEmail = emailChangeHolder.value;
      const emailChange = pendingLoginEmail
        ? await requestEmailChange({ id: pendingLoginEmail.userId, email: pendingLoginEmail.oldEmail }, pendingLoginEmail.newEmail)
        : null;
      res.json({ customer, ...(emailChange ? { emailChangePending: true, ...emailChange } : {}) });
    })
  );

  router.delete('/admin/customers/:id', requireAuth, ...deps.requireAdminPermission('manage_customers'), handle(async (req, res) => {
    await dbStore.withSql(async (ctx) => {
      await ctx.transaction(async (tx) => {
        const current = await lockCustomerById(tx, req.params.id);
        if (!current) throw new HttpError(404, 'Konsumen tidak ditemukan.');
        const deletedAt = new Date().toISOString();
        await updateCustomer(tx, current.id, { deletedAt }, deletedAt);
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'SOFT_DELETE_CUSTOMER',
          entity: 'Customer',
          entityId: current.id,
          beforeData: { name: current.name, deletedAt: null },
          afterData: { deletedAt },
        }));
        return { id: current.id, audit };
      });
    });
    res.json({ ok: true });
  }));

  // ================= PROSPEK (PEGAWAI / ADMIN) =================
  router.get(
    '/pegawai/leads',
    requireAuth, deps.requirePegawaiPermission('manage_own_leads'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const result = await dbStore.withSql(async ({ db }) => {
        // Prospek yang sudah punya akun konsumen tidak lagi ditampilkan di menu Prospek.
        const leads = await excludeLeadsWithAccounts(db, req.session!.role === 'ADMIN'
          ? await listLeadsForViewer(db, { all: true })
          : await listLeadsForViewer(db, { employeeId: (await viewerEmployeeId(db, req)) ?? null }));
        // Catatan tindak lanjut marketing lain tidak ikut terkirim: hanya aktivitas prospek yang terlihat.
        return { leads, activities: await listLeadActivities(db, leads.map((lead) => lead.id)) };
      });
      res.json(result);
    })
  );

  router.post(
    '/pegawai/leads/:id/activity',
    requireAuth, deps.requirePegawaiPermission('manage_own_leads'), requireRole(['PEGAWAI', 'ADMIN']),
    handle(async (req, res) => {
      const { status, note } = (req.body || {}) as { status?: unknown; note?: unknown };
      const result = await dbStore.withSql(async (ctx) => {
        const written = await ctx.transaction(async (tx) => {
          const lead = await lockLeadById(tx, req.params.id);
          if (!lead) throw new HttpError(404, 'Prospek tidak ditemukan.');
          const employeeId = await viewerEmployeeId(tx, req);
          // Prospek tanpa Marketing PJ hanya dapat ditugaskan Admin; pegawai hanya menindaklanjuti prospek miliknya.
          if (req.session!.role === 'PEGAWAI' && (!employeeId || lead.employeeId !== employeeId)) {
            throw new HttpError(403, lead.employeeId ? 'Prospek ini ditangani oleh marketing lain.' : 'Prospek ini belum ditugaskan Admin kepada Anda.');
          }
          if (typeof note !== 'string' || note.trim().length < 2) throw new HttpError(400, 'Catatan tindak lanjut wajib diisi.');
          if (status === 'TIDAK_BERHASIL' && note.trim().length < 5) throw new HttpError(400, 'Alasan tidak tertarik wajib diisi minimal 5 karakter.');
          if (status !== undefined && status !== '' && !LEAD_STATUSES.includes(status as LeadStatus)) {
            throw new HttpError(400, 'Status prospek tidak valid.');
          }
          const now = new Date().toISOString();
          const nextStatus = (status ? status : lead.status) as LeadStatus;
          await tx.query('UPDATE hck_leads SET status = $2, updated_at = $3 WHERE id = $1', [lead.id, nextStatus, now]);
          const activity: LeadActivity = {
            id: makeId('lact'),
            leadId: lead.id,
            employeeId: employeeId || 'ADMIN',
            employeeName: req.session!.name,
            note: note.trim().slice(0, 500),
            statusAfter: nextStatus,
            createdAt: now,
          };
          await insertLeadActivity(tx, activity);
          return { leadId: lead.id, activity };
        });
        const [lead] = await selectRows(ctx.db, 'hck_leads', { where: 'id = $1', params: [written.leadId] });
        return { lead, activity: written.activity };
      });
      res.status(201).json(result);
    })
  );

  router.put('/admin/leads/:id/assign', requireAuth, ...deps.requireAdminPermission('manage_customers'), handle(async (req, res) => {
    const employeeId = (req.body || {}).employeeId;
    if (employeeId !== null && typeof employeeId !== 'string') throw new HttpError(400, 'Pilih Marketing PJ untuk prospek ini.');
    const result = await dbStore.withSql(async (ctx) => {
      const written = await ctx.transaction(async (tx) => {
        const lead = await lockLeadById(tx, req.params.id);
        if (!lead) throw new HttpError(404, 'Prospek tidak ditemukan.');
        const nextEmployee = employeeId ? await findEmployeeById(tx, employeeId) : null;
        if (employeeId && (!nextEmployee || !isEligiblePj(nextEmployee))) {
          throw new HttpError(400, 'Marketing PJ yang dipilih tidak valid atau tidak aktif.');
        }
        if ((lead.employeeId || null) === (nextEmployee?.id || null)) return { lead, unchanged: true as const };
        const now = new Date().toISOString();
        await tx.query('UPDATE hck_leads SET employee_id = $2, updated_at = $3 WHERE id = $1', [lead.id, nextEmployee?.id ?? null, now]);
        const notificationIds = nextEmployee
          ? await insertNotifications(tx, [{
              userId: nextEmployee.userId,
              title: 'Prospek Baru Ditugaskan',
              message: `Admin menugaskan prospek ${lead.name} kepada Anda. Segera lakukan tindak lanjut.`,
              category: 'PENGAJUAN',
              link: '/pegawai/dashboard',
              createdAt: now,
            }])
          : [];
        const audit = await insertAudit(tx, auditFor(req, {
          action: nextEmployee ? 'ASSIGN_LEAD' : 'UNASSIGN_LEAD',
          entity: 'Lead',
          entityId: lead.id,
          beforeData: { employeeId: lead.employeeId ?? null },
          afterData: { employeeId: nextEmployee?.id ?? null },
        }));
        return { leadId: lead.id, notificationIds, audit, unchanged: false as const };
      });
      if (written.unchanged) return { lead: written.lead, unchanged: true };
      return { lead: (await selectRows(ctx.db, 'hck_leads', { where: 'id = $1', params: [written.leadId] }))[0] };
    });
    res.json(result);
  }));

  // ================= SURVEI (PEGAWAI / ADMIN) =================
  const respondToSurvey = handle(async (req, res) => {
    const action = (req.body || {}).action;
    const survey = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const current = await lockSurveyById(tx, req.params.id);
        if (!current) throw new HttpError(404, 'Jadwal survei tidak ditemukan.');
        if (current.status !== 'MENUNGGU_PEGAWAI') throw new HttpError(409, 'Jadwal survei ini sudah diproses.');
        if (req.session!.role === 'PEGAWAI' && (await viewerEmployeeId(tx, req)) !== current.employeeId) {
          throw new HttpError(403, 'Jadwal survei hanya dapat ditangani Marketing PJ konsumen.');
        }
        if (action !== 'SETUJUI' && action !== 'REKOMENDASI') throw new HttpError(400, 'Tindakan jadwal survei tidak valid.');
        const customer = await findCustomerById(tx, current.customerId, { includeDeleted: true });
        if (!customer) throw new HttpError(404, 'Konsumen survei tidak ditemukan.');
        const now = new Date().toISOString();

        let drafts: NotificationDraft[];
        let next: Partial<Survey>;
        if (action === 'REKOMENDASI') {
          const parsed = createSurveyScheduleSchema.safeParse({
            scheduledAt: req.body.recommendedAt,
            locationNote: req.body.recommendedLocationNote,
          });
          if (!parsed.success || !deps.isValidSchedule(parsed.data.scheduledAt)) {
            throw new HttpError(400, 'Tanggal, waktu, dan tempat rekomendasi wajib diisi dengan benar.');
          }
          const recommendationNote = typeof req.body.recommendationNote === 'string' ? req.body.recommendationNote.trim().slice(0, 500) : '';
          next = {
            recommendedAt: parsed.data.scheduledAt,
            recommendedLocationNote: parsed.data.locationNote,
            recommendationNote,
            decisionNote: recommendationNote || 'Marketing PJ merekomendasikan jadwal alternatif; menunggu keputusan konsumen.',
            status: 'MENUNGGU_KONSUMEN',
          };
          drafts = await surveyNotifications(
            tx, current, 'Marketing Merekomendasikan Jadwal Survei',
            `Marketing PJ mengusulkan ${next.recommendedAt} di ${next.recommendedLocationNote}.${recommendationNote ? ` Catatan: ${recommendationNote}` : ''} Silakan setujui atau tolak rekomendasi.`,
            '/konsumen/progres', now, req.session!.userId
          );
        } else {
          next = { status: 'DIJADWALKAN', decisionNote: 'Marketing PJ menyetujui jadwal dan tempat yang diajukan konsumen.' };
          drafts = await surveyNotifications(
            tx, current, 'Jadwal Survei Disetujui',
            `Marketing PJ menyetujui survei pada ${current.scheduledAt} di ${current.locationNote}.`,
            '/konsumen/progres', now, req.session!.userId
          );
        }
        await updateSurvey(tx, current.id, next, now);
        const notificationIds = await insertNotifications(tx, drafts);
        const audit = await insertAudit(tx, auditFor(req, {
          action: action === 'SETUJUI' ? 'APPROVE_SURVEY_SCHEDULE' : 'RECOMMEND_SURVEY_SCHEDULE',
          entity: 'Survey',
          entityId: current.id,
          beforeData: { status: current.status, scheduledAt: current.scheduledAt, locationNote: current.locationNote },
          afterData: {
            status: next.status,
            scheduledAt: current.scheduledAt,
            locationNote: current.locationNote,
            recommendedAt: next.recommendedAt ?? current.recommendedAt,
            recommendedLocationNote: next.recommendedLocationNote ?? current.recommendedLocationNote,
          },
        }));
        return { id: current.id, notificationIds, audit };
      });
      return mapSurveyRow((await ctx.db.query('SELECT * FROM hck_surveys WHERE id = $1', [result.id])).rows[0]);
    });
    res.json({ survey });
  });
  router.put('/pegawai/surveys/:id/respond', requireAuth, deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI']), respondToSurvey);
  router.put('/admin/surveys/:id/respond', requireAuth, ...deps.requireAdminPermission('manage_applications'), respondToSurvey);

  router.post(
    '/admin/surveys',
    requireAuth, deps.elevateFor('manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['ADMIN', 'PEGAWAI']),
    handle(async (req, res) => {
      const { applicationId, scheduledAt, locationNote } = (req.body || {}) as Record<string, unknown>;
      const created = await dbStore.withSql(async (ctx) => {
        const result = await ctx.transaction(async (tx) => {
          const appRow = typeof applicationId === 'string'
            ? (await tx.query('SELECT * FROM hck_applications WHERE id = $1', [applicationId])).rows[0]
            : undefined;
          if (!appRow) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
          const app = mapApplicationRow(appRow);
          if (req.session!.role === 'PEGAWAI' && (await viewerEmployeeId(tx, req)) !== app.employeeId) {
            throw new HttpError(403, 'Jadwal survei hanya dapat dibuat Marketing PJ konsumen.');
          }
          const parsed = createSurveyScheduleSchema.safeParse({ scheduledAt, locationNote: locationNote || 'Lokasi Proyek' });
          if (!parsed.success || !deps.isValidSchedule(parsed.data.scheduledAt)) {
            throw new HttpError(400, 'Tanggal, waktu, dan tempat survei wajib diisi dengan benar.');
          }
          const now = new Date().toISOString();
          const survey: Survey = {
            id: makeId('srv'),
            applicationId: app.id,
            customerId: app.customerId,
            employeeId: app.employeeId,
            scheduledAt: parsed.data.scheduledAt,
            locationNote: parsed.data.locationNote,
            customerNote: parsed.data.customerNote,
            status: 'DIJADWALKAN',
            resultNote: '',
            createdAt: now,
            updatedAt: now,
          };
          await insertSurvey(tx, survey);
          const customer = await findCustomerById(tx, app.customerId, { includeDeleted: true });
          const notificationIds = customer?.userId
            ? await insertNotifications(tx, [{
                userId: customer.userId,
                title: 'Jadwal Survei Lokasi Dibuat',
                message: `Survei untuk pengajuan ${app.applicationNumber} dijadwalkan pada ${survey.scheduledAt}.`,
                category: 'SURVEI',
                link: '/konsumen/progres',
                createdAt: now,
              }])
            : [];
          return { survey, app, notificationIds };
        });
        return result;
      });
      const whatsapp = await dispatchWhatsappMessage(
        created.app.applicantPhone,
        `Pengingat Survei Lokasi PT Handayani Citra Khatulistiwa: Pengajuan ${created.app.applicationNumber} dijadwalkan pada ${created.survey.scheduledAt} di ${created.survey.locationNote}.`
      );
      res.status(201).json({ survey: created.survey, whatsapp });
    })
  );
}
