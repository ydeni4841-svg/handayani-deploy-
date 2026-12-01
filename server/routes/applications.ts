import type { RequestHandler, Router } from 'express';
import { dbStore, makeId } from '../store.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { findEmployeeById, findEmployeeByUserId, insertAudit, isUniqueViolation } from '../repositories/accounts.ts';
import { findActiveCustomerByUserId, findCustomerById, insertNotifications, lockCustomerById, stakeholderUserIds, updateCustomer, type NotificationDraft } from '../repositories/crm.ts';
import {
  CLOSED_APPLICATION_STAGES,
  findApplicationById,
  insertApplication,
  insertDocument,
  insertHistory,
  latestDocument,
  listApplicationsForCustomer,
  lockApplicationById,
  nextApplicationNumber,
  nextRevisionNumber,
} from '../repositories/applications.ts';
import {
  mapApplicationHistoryRow,
  mapConversationRow,
  mapDocumentRow,
  mapHouseTypeRow,
  mapHouseUnitRow,
  mapNotificationRow,
  mapProjectRow,
  mapSurveyRow,
} from '../neon-store.ts';
import { buildDocumentFileName, customerHasAkad } from '../../src/shared/domain.ts';
import { createApplicationSchema } from '../../src/shared/validation.ts';
import type { Application, DocumentCategory, DocumentRecord, NotificationItem } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Tahap 3 (bagian konsumen) migrasi SQL — pembuatan pengajuan, unggah dokumen konsumen, overview portal konsumen.
 * Kontrak API tidak berubah.
 */

export const DOCUMENT_CATEGORIES: readonly DocumentCategory[] = [
  'KTP', 'KK', 'NPWP', 'SLIP_GAJI', 'SURAT_KERJA', 'REKENING_KORAN', 'BUKU_NIKAH',
  'KTP_PASANGAN', 'NIB', 'PEMBUKUAN_KEUANGAN', 'DOKUMEN_USAHA', 'PENDUKUNG',
];

export interface ApplicationRouteDeps {
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
  requirePegawaiPermission: (permission: string) => RequestHandler;
}

async function applicationNotifications(
  db: SqlExecutor,
  application: Pick<Application, 'customerId' | 'employeeId'>,
  title: string,
  message: string,
  category: NotificationItem['category'],
  link: string,
  createdAt: string,
  excludeUserId?: string
): Promise<NotificationDraft[]> {
  const recipients = await stakeholderUserIds(db, { customerId: application.customerId, employeeId: application.employeeId, excludeUserId });
  return recipients.map((userId) => ({ userId, title, message, category, link, createdAt }));
}

type SubmissionSource = 'KONSUMEN' | 'PEGAWAI' | 'ADMIN';

export function registerApplicationRoutes(router: Router, deps: ApplicationRouteDeps): void {
  // ---------------------------------------------------------------- Buat pengajuan
  const createApplication = (submissionSource: SubmissionSource) =>
    handle(async (req: AuthedRequest, res) => {
      const parsed = createApplicationSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data pengajuan tidak valid.');
      const initialDocuments = parsed.data.initialDocuments;
      if (!initialDocuments) throw new HttpError(400, 'Berkas KTP dan Kartu Keluarga wajib dilampirkan.');
      const houseUnitId = parsed.data.houseUnitId || undefined;

      /** Semua aturan bisnis; dipanggil saat validasi awal dan lagi di dalam transaksi (dengan baris terkunci). */
      const validate = async (db: SqlExecutor, lock: boolean) => {
        const found = submissionSource === 'KONSUMEN'
          ? await findActiveCustomerByUserId(db, req.session!.userId)
          : parsed.data.customerId ? await findCustomerById(db, parsed.data.customerId) : null;
        if (!found) throw new HttpError(404, 'Profil konsumen tidak ditemukan.');
        const customer = lock ? await lockCustomerById(db, found.id) : found;
        if (!customer) throw new HttpError(404, 'Profil konsumen tidak ditemukan.');
        if (submissionSource === 'KONSUMEN') {
          const { rows } = await db.query("SELECT 1 FROM hck_surveys WHERE customer_id = $1 AND status <> 'DIBATALKAN' LIMIT 1", [customer.id]);
          if (rows.length === 0) throw new HttpError(409, 'Ajukan jadwal survei terlebih dahulu sebelum mengajukan rumah.');
        }
        if (submissionSource === 'PEGAWAI') {
          const employee = await findEmployeeByUserId(db, req.session!.userId);
          if (!employee || customer.employeeId !== employee.id) throw new HttpError(403, 'Anda hanya dapat membuat pengajuan untuk konsumen binaan Anda.');
        }
        const applications = await listApplicationsForCustomer(db, customer.id);
        if (customerHasAkad(applications, customer.id)) {
          throw new HttpError(409, 'Konsumen ini sudah terverifikasi akad sehingga tidak dapat membuat pengajuan baru.');
        }
        if (applications.some((entry) => !CLOSED_APPLICATION_STAGES.includes(entry.stage))) {
          throw new HttpError(409, 'Masih ada pengajuan rumah aktif untuk konsumen ini.');
        }
        const project = (await db.query('SELECT * FROM hck_projects WHERE id = $1', [parsed.data.projectId])).rows[0];
        const houseType = (await db.query('SELECT * FROM hck_house_types WHERE id = $1 AND project_id = $2', [parsed.data.houseTypeId, parsed.data.projectId])).rows[0];
        if (!project || !houseType) throw new HttpError(400, 'Proyek atau tipe rumah tidak ditemukan.');
        if (houseUnitId) {
          const unitRow = (await db.query(`SELECT * FROM hck_house_units WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [houseUnitId])).rows[0];
          const unit = unitRow ? mapHouseUnitRow(unitRow) : null;
          if (!unit || unit.status !== 'TERSEDIA' || unit.houseTypeId !== houseType.id) {
            throw new HttpError(400, 'Unit yang dipilih tidak tersedia untuk tipe rumah ini.');
          }
        }
        return { customer, projectId: String(project.id), houseTypeId: String(houseType.id) };
      };

      // Fase 1: validasi cepat lalu unggah berkas di luar operasi database (unggah bisa lambat).
      await dbStore.withSql(({ db }) => validate(db, false));
      const uploads: Array<{ category: 'KTP' | 'KK'; originalName: string; stored: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>> }> = [];
      try {
        for (const category of ['KTP', 'KK'] as const) {
          const file = initialDocuments[category];
          const stored = await storageAdapter.savePrivateFile({
            folder: 'documents',
            originalName: file.originalName,
            mimeType: file.mimeType,
            base64Data: file.base64Data,
            maxBytes: 3 * 1024 * 1024,
          });
          uploads.push({ category, originalName: file.originalName, stored });
        }
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Berkas KTP/KK tidak dapat disimpan.');
      }

      // Fase 2: transaksi — aturan dicek ulang dengan baris konsumen & unit terkunci.
      const result = await dbStore.withSql(async (ctx) => {
        let written: { application: Application; documents: DocumentRecord[]; customerId: string; historyId: string; surveyIds: string[]; notificationIds: string[]; audit: Awaited<ReturnType<typeof insertAudit>> } | null = null;
        for (let attempt = 0; attempt < 3 && !written; attempt += 1) {
          try {
            written = await ctx.transaction(async (tx) => {
              const { customer, projectId, houseTypeId } = await validate(tx, true);
              const now = new Date().toISOString();
              const isCustomer = submissionSource === 'KONSUMEN';
              const application: Application = {
                id: makeId('app'),
                applicationNumber: await nextApplicationNumber(tx),
                customerId: customer.id,
                employeeId: customer.employeeId,
                projectId,
                houseTypeId,
                houseUnitId,
                stage: isCustomer ? 'PENGAJUAN_DITERIMA' : 'MENUNGGU_SLIK_OJK',
                submissionSource,
                createdByUserId: req.session!.userId,
                createdRole: req.session!.role,
                reviewNote: '',
                slikOutcomeNote: '',
                documentsSnapshot: [],
                bankApprovalStatus: 'BELUM_DIAJUKAN',
                applicantName: parsed.data.applicantName,
                applicantPhone: parsed.data.applicantPhone,
                applicantEmail: parsed.data.applicantEmail,
                occupation: parsed.data.occupation,
                monthlyIncome: parsed.data.monthlyIncome,
                additionalNotes: parsed.data.additionalNotes,
                createdAt: now,
                updatedAt: now,
              };
              await insertApplication(tx, application);
              const documents: DocumentRecord[] = uploads.map(({ category, originalName, stored }) => ({
                id: makeId('doc'),
                applicationId: application.id,
                customerId: customer.id,
                uploadedByUserId: req.session!.userId,
                category,
                originalName: buildDocumentFileName(category, customer.name, stored.mimeType, originalName),
                mimeType: stored.mimeType,
                sizeBytes: stored.sizeBytes,
                storageKey: stored.storageKey,
                status: isCustomer ? 'MENUNGGU_VERIFIKASI' : 'TERVERIFIKASI',
                reviewNote: '',
                verifiedByUserId: isCustomer ? undefined : req.session!.userId,
                verifiedByName: isCustomer ? undefined : req.session!.name,
                verifiedAt: isCustomer ? undefined : now,
                revisionNumber: 1,
                createdAt: now,
                updatedAt: now,
              }));
              for (const document of documents) await insertDocument(tx, document);
              if (houseUnitId) {
                await tx.query("UPDATE hck_house_units SET status = 'DIPESAN', updated_at = $2 WHERE id = $1", [houseUnitId, now]);
              }
              const historyId = await insertHistory(tx, {
                applicationId: application.id,
                stage: application.stage,
                note: submissionSource === 'PEGAWAI'
                  ? 'Pengajuan dibuat oleh Marketing PJ; pemeriksaan SLIK dapat dimulai.'
                  : 'Pengajuan rumah dan dokumen KTP/KK dikirim oleh konsumen.',
                changedByUserId: req.session!.userId,
                changedByName: req.session!.name,
                createdAt: now,
              });
              // Survei yang belum terhubung ke pengajuan dikaitkan ke pengajuan baru ini (survei terbaru).
              const surveys = await tx.query(
                `UPDATE hck_surveys SET application_id = $2 WHERE id = (
                   SELECT id FROM hck_surveys WHERE customer_id = $1 AND status <> 'DIBATALKAN' AND application_id IS NULL ORDER BY created_at DESC LIMIT 1
                 ) RETURNING id`,
                [customer.id, application.id]
              );
              await updateCustomer(tx, customer.id, { interestedProductId: houseTypeId, leadStatus: 'PENGAJUAN' }, now);
              const drafts = isCustomer
                ? [
                    ...(await applicationNotifications(tx, application, 'Pengajuan Rumah Baru',
                      `${customer.name} mengirim pengajuan ${application.applicationNumber}; mohon tinjau pilihan rumah dan dokumen KTP/KK.`,
                      'PENGAJUAN', '/admin/dashboard', now, req.session!.userId)),
                    { userId: req.session!.userId, title: 'Pengajuan Berhasil Dikirim', message: `Nomor pengajuan Anda ${application.applicationNumber}.`, category: 'PENGAJUAN' as const, link: '/konsumen/progres', createdAt: now },
                  ]
                : await applicationNotifications(tx, application,
                    `Pengajuan Rumah Dibuat ${submissionSource === 'PEGAWAI' ? 'Marketing PJ' : 'Admin'}`,
                    `${submissionSource === 'PEGAWAI' ? 'Marketing PJ' : 'Admin'} ${req.session!.name} membuat pengajuan ${application.applicationNumber} untuk ${customer.name}. Pengajuan langsung memasuki tahap Menunggu SLIK OJK.`,
                    'PENGAJUAN', '/admin/dashboard', now, req.session!.userId);
              const notificationIds = await insertNotifications(tx, drafts);
              const audit = await insertAudit(tx, auditFor(req, {
                action: 'CREATE_APPLICATION',
                entity: 'Application',
                entityId: application.id,
                afterData: { applicationNumber: application.applicationNumber, houseTypeId, submissionSource },
              }));
              return { application, documents, customerId: customer.id, historyId, surveyIds: surveys.rows.map((row) => String(row.id)), notificationIds, audit };
            });
          } catch (error) {
            // Nomor pengajuan bentrok dengan instance/request lain: ulangi dengan nomor berikutnya.
            const constraint = (error as { constraint?: string }).constraint || '';
            if (isUniqueViolation(error) && constraint.includes('application_number') && attempt < 2) continue;
            throw error;
          }
        }
        if (!written) throw new HttpError(409, 'Nomor pengajuan sedang dipakai. Silakan coba lagi.');
        return written;
      });
      res.status(201).json({ application: result.application, documents: result.documents });
    });

  router.post('/konsumen/applications', requireAuth, requireRole(['KONSUMEN']), createApplication('KONSUMEN'));
  router.post('/pegawai/applications', requireAuth, deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI']), createApplication('PEGAWAI'));
  router.post('/admin/applications', requireAuth, ...deps.requireAdminPermission('manage_applications'), createApplication('ADMIN'));

  // ---------------------------------------------------------------- Unggah dokumen oleh konsumen
  router.post('/konsumen/documents', requireAuth, requireRole(['KONSUMEN', 'ADMIN']), handle(async (req, res) => {
    const { applicationId, category, originalName, mimeType, base64Data, description } = (req.body || {}) as Record<string, unknown>;
    if (typeof applicationId !== 'string' || typeof category !== 'string' || typeof originalName !== 'string'
      || typeof mimeType !== 'string' || typeof base64Data !== 'string' || !applicationId || !category || !originalName || !mimeType || !base64Data) {
      throw new HttpError(400, 'Semua field dokumen wajib diisi.');
    }
    if (!DOCUMENT_CATEGORIES.includes(category as DocumentCategory)) throw new HttpError(400, 'Kategori dokumen tidak valid.');
    const descriptionText = typeof description === 'string' ? description.trim() : '';
    if (category === 'PENDUKUNG' && !descriptionText) throw new HttpError(400, 'Keterangan wajib diisi untuk dokumen lainnya.');

    const validate = async (db: SqlExecutor, lock: boolean) => {
      const customer = await findActiveCustomerByUserId(db, req.session!.userId);
      const app = lock ? await lockApplicationById(db, applicationId) : await findApplicationById(db, applicationId);
      if (!customer || !app || (app.customerId !== customer.id && req.session!.role !== 'ADMIN')) {
        throw new HttpError(403, 'Tidak berhak mengunggah dokumen untuk pengajuan ini.');
      }
      if (app.stage !== 'SLIK_LOLOS' && !(app.stage === 'PENGAJUAN_DITERIMA' && (category === 'KTP' || category === 'KK'))) {
        throw new HttpError(409, 'Dokumen persyaratan lengkap baru dapat diunggah setelah konsumen lolos SLIK OJK.');
      }
      if ((await latestDocument(db, app.id, category as DocumentCategory))?.status === 'TERVERIFIKASI') {
        throw new HttpError(409, 'Berkas yang sudah diterima tidak dapat diganti atau diunggah ulang.');
      }
      return { customer, application: app };
    };

    // Validasi dulu (tanpa kunci) agar berkas tidak diunggah untuk permintaan yang pasti ditolak.
    await dbStore.withSql(({ db }) => validate(db, false));
    let stored: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>>;
    try {
      stored = await storageAdapter.savePrivateFile({ folder: 'documents', originalName, mimeType, base64Data, maxBytes: 5 * 1024 * 1024 });
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Gagal menyimpan dokumen.');
    }

    const document = await dbStore.withSql(async (ctx) => {
      const written = await ctx.transaction(async (tx) => {
        const { customer, application } = await validate(tx, true);
        const now = new Date().toISOString();
        const record: DocumentRecord = {
          id: makeId('doc'),
          applicationId: application.id,
          customerId: application.customerId,
          uploadedByUserId: req.session!.userId,
          category: category as DocumentCategory,
          description: descriptionText.slice(0, 500),
          originalName: buildDocumentFileName(category as DocumentCategory, customer.name || application.applicantName, stored.mimeType, originalName, descriptionText),
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          storageKey: stored.storageKey,
          status: 'MENUNGGU_VERIFIKASI',
          reviewNote: '',
          revisionNumber: await nextRevisionNumber(tx, application.id, category as DocumentCategory),
          createdAt: now,
          updatedAt: now,
        };
        await insertDocument(tx, record);
        const notificationIds = await insertNotifications(tx, await applicationNotifications(
          tx, application, 'Dokumen Konsumen Diunggah',
          `${customer.name} mengunggah ${category} (revisi ${record.revisionNumber}) untuk pengajuan ${application.applicationNumber}.`,
          'DOKUMEN', '/admin/dashboard', now, req.session!.userId
        ));
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'UPLOAD_DOCUMENT',
          entity: 'DocumentRecord',
          entityId: record.id,
          afterData: { category, revisionNumber: record.revisionNumber },
        }));
        return { record, notificationIds, audit };
      });
      return written.record;
    });
    res.status(201).json({ document });
  }));

  // ---------------------------------------------------------------- Overview portal konsumen
  router.get('/konsumen/overview', requireAuth, requireRole(['KONSUMEN', 'ADMIN']), handle(async (req, res) => {
    const overview = await dbStore.withSql(async ({ db }) => {
      const customer = await findActiveCustomerByUserId(db, req.session!.userId);
      if (!customer) throw new HttpError(404, 'Profil konsumen belum terhubung.');
      const employee = await findEmployeeById(db, customer.employeeId);
      const applications = await listApplicationsForCustomer(db, customer.id);
      const applicationIds = applications.map((application) => application.id);
      const [histories, documents, surveys, notifications, conversations, projects, houseTypes, houseUnits] = await Promise.all([
        db.query('SELECT * FROM hck_application_histories WHERE application_id = ANY($1::text[]) ORDER BY created_at ASC', [applicationIds]),
        db.query('SELECT * FROM hck_documents WHERE customer_id = $1 ORDER BY created_at DESC', [customer.id]),
        db.query('SELECT * FROM hck_surveys WHERE customer_id = $1 ORDER BY created_at DESC', [customer.id]),
        db.query('SELECT * FROM hck_notifications WHERE user_id = $1 ORDER BY created_at DESC', [req.session!.userId]),
        db.query('SELECT * FROM hck_chat_conversations WHERE customer_id = $1', [customer.id]),
        db.query('SELECT * FROM hck_projects ORDER BY created_at ASC'),
        db.query('SELECT * FROM hck_house_types ORDER BY created_at ASC'),
        db.query('SELECT * FROM hck_house_units ORDER BY created_at ASC'),
      ]);
      return {
        customer,
        marketing: employee ? { id: employee.id, name: employee.name, phone: employee.phone, email: employee.email, position: employee.position } : null,
        applications,
        histories: histories.rows.map(mapApplicationHistoryRow),
        documents: documents.rows.map(mapDocumentRow),
        surveys: surveys.rows.map(mapSurveyRow),
        notifications: notifications.rows.map(mapNotificationRow),
        conversations: conversations.rows.map(mapConversationRow),
        projects: projects.rows.map(mapProjectRow),
        houseTypes: houseTypes.rows.map(mapHouseTypeRow),
        houseUnits: houseUnits.rows.map(mapHouseUnitRow),
      };
    });
    res.json(overview);
  }));
}
