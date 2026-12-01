import type { RequestHandler, Router } from 'express';
import { dbStore, makeId } from '../store.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { runSqlWrite } from './sql-runner.ts';
import { findEmployeeById, findEmployeeByUserId, insertAudit } from '../repositories/accounts.ts';
import { findCustomerById, insertNotifications, stakeholderUserIds, type NotificationDraft } from '../repositories/crm.ts';
import {
  findApplicationById,
  insertDocument,
  insertHistory,
  latestDocument,
  lockApplicationById,
  lockDocumentById,
  nextRevisionNumber,
  releaseApplicationUnit,
  updateApplication,
} from '../repositories/applications.ts';
import { DOCUMENT_CATEGORIES } from './applications.ts';
import {
  APPLICATION_STAGE_LABELS,
  APPLICATION_STAGE_ORDER,
  downPaymentBlockReason,
  buildDocumentFileName,
  canAdvanceToStage,
  getRequiredCustomerDocumentCategories,
  isAkadLockedStage,
  isEligiblePj,
} from '../../src/shared/domain.ts';
import { dispatchWhatsappMessage } from '../whatsapp.ts';
import type { Application, ApplicationStage, DocumentCategory, DocumentRecord, NotificationItem } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';
import { selectRows } from '../neon-store.ts';
import { isUniqueViolation } from '../repositories/accounts.ts';
import {
  cancelSalesForApplication,
  hasDownPaymentForApplication,
  downPaymentStatusesForApplications,
  parseDownPaymentInput,
  recordDownPayment,
  revertHandoverSettlement,
  settleSaleOnHandover,
  type DownPaymentInput,
} from '../repositories/down-payment.ts';

/**
 * Tahap 3 (workflow) migrasi SQL — review Marketing PJ, hasil SLIK OJK, unggah dokumen oleh pegawai,
 * verifikasi dokumen, dan submit dokumen lengkap ke bank. Kontrak API tidak berubah.
 */

export interface WorkflowRouteDeps {
  elevateFor: (...permissions: string[]) => RequestHandler;
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
  requirePegawaiPermission: (permission: string) => RequestHandler;
}

async function notifyStakeholders(
  tx: SqlExecutor,
  application: Pick<Application, 'customerId' | 'employeeId'>,
  title: string,
  message: string,
  category: NotificationItem['category'],
  link: string,
  createdAt: string,
  excludeUserId?: string
): Promise<string[]> {
  const recipients = await stakeholderUserIds(tx, { customerId: application.customerId, employeeId: application.employeeId, excludeUserId });
  const drafts: NotificationDraft[] = recipients.map((userId) => ({ userId, title, message, category, link, createdAt }));
  return insertNotifications(tx, drafts);
}

/** Pegawai hanya boleh menangani pengajuan konsumen binaannya; Admin (termasuk pegawai yang dielevasi) bebas. */
async function assertMarketingOwner(tx: SqlExecutor, req: AuthedRequest, employeeId: string, message: string): Promise<void> {
  if (req.session!.role !== 'PEGAWAI') return;
  const employee = await findEmployeeByUserId(tx, req.session!.userId);
  if (!employee || employee.id !== employeeId) throw new HttpError(403, message);
}

function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const BANK_STATUSES: Application['bankApprovalStatus'][] = ['BELUM_DIAJUKAN', 'DALAM_PROSES', 'DISETUJUI', 'DITOLAK'];
const WORKFLOW_NEXT_STAGE: Partial<Record<ApplicationStage, ApplicationStage>> = {
  SLIK_LOLOS: 'PENGAJUAN_KE_BANK',
  PENGAJUAN_KE_BANK: 'ANALISIS_BANK',
  ANALISIS_BANK: 'MENUNGGU_PERSETUJUAN',
  MENUNGGU_PERSETUJUAN: 'SP3K',
  SP3K: 'AKAD',
  AKAD: 'SERAH_TERIMA',
};
const STAGES_AFTER_SLIK_PASSED: readonly ApplicationStage[] = [
  'SLIK_LOLOS', 'VERIFIKASI_DATA', 'VERIFIKASI_DOKUMEN', 'PROSES_SURVEI', 'PENGAJUAN_KE_BANK',
  'ANALISIS_BANK', 'MENUNGGU_PERSETUJUAN', 'SP3K', 'AKAD', 'SERAH_TERIMA',
];

export function registerWorkflowRoutes(router: Router, deps: WorkflowRouteDeps): void {
  const runWorkflow = runSqlWrite;

  // ---------------------------------------------------------------- Review Marketing PJ
  const reviewApplication = handle(async (req, res) => {
    const result = await runWorkflow(async (tx) => {
      const application = await lockApplicationById(tx, req.params.id);
      if (!application) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
      if (application.stage !== 'PENGAJUAN_DITERIMA' || application.submissionSource !== 'KONSUMEN') {
        throw new HttpError(409, 'Pengajuan ini tidak menunggu persetujuan Marketing PJ.');
      }
      await assertMarketingOwner(tx, req, application.employeeId, 'Pengajuan hanya dapat ditangani Marketing PJ konsumen.');
      const decision = req.body?.decision;
      if (decision !== 'SETUJUI' && decision !== 'TOLAK') throw new HttpError(400, 'Pilihan persetujuan pengajuan tidak valid.');
      const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
      if (decision === 'TOLAK' && reason.length < 5) throw new HttpError(400, 'Alasan penolakan minimal 5 karakter.');

      const now = new Date().toISOString();
      const stage: ApplicationStage = decision === 'SETUJUI' ? 'MENUNGGU_SLIK_OJK' : 'PENGAJUAN_DITOLAK';
      await updateApplication(tx, application.id, { stage, reviewNote: decision === 'TOLAK' ? reason : '', reviewedByUserId: req.session!.userId, reviewedAt: now }, now);
      if (stage === 'PENGAJUAN_DITOLAK') await releaseApplicationUnit(tx, application, now);
      const note = decision === 'SETUJUI'
        ? 'Marketing PJ menyetujui pengajuan rumah; proses berlanjut ke Menunggu SLIK OJK.'
        : `Pengajuan ditolak Marketing PJ. Alasan: ${reason}`;
      await insertHistory(tx, { applicationId: application.id, stage, note, changedByUserId: req.session!.userId, changedByName: req.session!.name, createdAt: now });
      const notificationIds = await notifyStakeholders(
        tx, application,
        decision === 'SETUJUI' ? 'Pengajuan Rumah Disetujui' : 'Pengajuan Rumah Ditolak',
        decision === 'SETUJUI'
          ? `Pengajuan ${application.applicationNumber} disetujui dan berlanjut ke tahap Menunggu SLIK OJK.`
          : `Pengajuan ${application.applicationNumber} ditolak. Alasan: ${reason}`,
        'PENGAJUAN', '/admin/dashboard', now, req.session!.userId
      );
      const audit = await insertAudit(tx, auditFor(req, {
        action: decision === 'SETUJUI' ? 'APPROVE_APPLICATION' : 'REJECT_APPLICATION',
        entity: 'Application',
        entityId: application.id,
        afterData: { stage, reviewNote: decision === 'TOLAK' ? reason : '' },
      }));
      return { id: application.id, notificationIds, audit };
    });
    res.json({ application: await dbStore.withSql(({ db }) => findApplicationById(db, result.id)) });
  });
  router.put('/pegawai/applications/:id/review', requireAuth, deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI']), reviewApplication);
  router.put('/admin/applications/:id/review', requireAuth, ...deps.requireAdminPermission('manage_applications'), reviewApplication);

  // ---------------------------------------------------------------- Hasil SLIK OJK
  const decideSlik = handle(async (req, res) => {
    const result = await runWorkflow(async (tx) => {
      const application = await lockApplicationById(tx, req.params.id);
      if (!application) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
      if (application.stage !== 'MENUNGGU_SLIK_OJK') throw new HttpError(409, 'Pengajuan tidak sedang menunggu hasil SLIK OJK.');
      await assertMarketingOwner(tx, req, application.employeeId, 'Pemeriksaan SLIK hanya dapat dilakukan Marketing PJ konsumen.');
      const passed = req.body?.passed;
      if (typeof passed !== 'boolean') throw new HttpError(400, 'Hasil SLIK OJK wajib dipilih.');
      const outcomeNote = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
      if (!passed && outcomeNote.length < 5) throw new HttpError(400, 'Keterangan hasil SLIK wajib diisi minimal 5 karakter.');

      const now = new Date().toISOString();
      const stage: ApplicationStage = passed ? 'SLIK_LOLOS' : 'SLIK_TIDAK_LOLOS';
      await updateApplication(tx, application.id, { stage, slikOutcomeNote: outcomeNote, slikReviewedByUserId: req.session!.userId, slikReviewedAt: now }, now);
      if (!passed) await releaseApplicationUnit(tx, application, now);
      const note = passed
        ? 'Konsumen dinyatakan lolos SLIK OJK; dokumen persyaratan KPR dapat dilengkapi.'
        : `Konsumen dinyatakan tidak lolos SLIK OJK. Keterangan untuk konsumen: ${outcomeNote}`;
      await insertHistory(tx, { applicationId: application.id, stage, note, changedByUserId: req.session!.userId, changedByName: req.session!.name, createdAt: now });
      const notificationIds = await notifyStakeholders(
        tx, application, passed ? 'SLIK OJK Lolos' : 'SLIK OJK Tidak Lolos',
        `Pengajuan ${application.applicationNumber}: ${passed ? note : outcomeNote}`,
        'PENGAJUAN', '/admin/dashboard', now, req.session!.userId
      );
      const audit = await insertAudit(tx, auditFor(req, {
        action: passed ? 'SLIK_PASSED' : 'SLIK_FAILED',
        entity: 'Application',
        entityId: application.id,
        beforeData: { stage: application.stage, slikOutcomeNote: application.slikOutcomeNote || '' },
        afterData: { stage, slikOutcomeNote: outcomeNote, slikReviewedAt: now },
      }));
      return { id: application.id, notificationIds, audit };
    });
    res.json({ application: await dbStore.withSql(({ db }) => findApplicationById(db, result.id)) });
  });
  router.put('/pegawai/applications/:id/slik', requireAuth, deps.requirePegawaiPermission('view_own_customers'), requireRole(['PEGAWAI']), decideSlik);
  router.put('/admin/applications/:id/slik', requireAuth, ...deps.requireAdminPermission('manage_applications'), decideSlik);

  // ---------------------------------------------------------------- Unggah dokumen oleh Marketing PJ / Admin (langsung diterima)
  router.post(
    '/workflow/applications/:id/documents',
    requireAuth, deps.elevateFor('manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['ADMIN', 'PEGAWAI']),
    handle(async (req, res) => {
      const { category, originalName, mimeType, base64Data, description } = (req.body || {}) as Record<string, unknown>;
      const descriptionText = typeof description === 'string' ? description.trim() : '';
      const validate = async (db: SqlExecutor, lock: boolean) => {
        const application = lock ? await lockApplicationById(db, req.params.id) : await findApplicationById(db, req.params.id);
        if (!application) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
        await assertMarketingOwner(db, req, application.employeeId, 'Dokumen hanya dapat diunggah Marketing PJ konsumen.');
        if (application.stage !== 'SLIK_LOLOS') throw new HttpError(409, 'Dokumen persyaratan dapat diunggah setelah konsumen lolos SLIK OJK.');
        if (typeof category !== 'string' || !DOCUMENT_CATEGORIES.includes(category as DocumentCategory)
          || typeof originalName !== 'string' || !originalName || typeof mimeType !== 'string' || !mimeType || typeof base64Data !== 'string' || !base64Data) {
          throw new HttpError(400, 'Kategori dan berkas dokumen wajib diisi.');
        }
        if (category === 'PENDUKUNG' && !descriptionText) throw new HttpError(400, 'Keterangan wajib diisi untuk dokumen lainnya.');
        if ((await latestDocument(db, application.id, category as DocumentCategory))?.status === 'TERVERIFIKASI') {
          throw new HttpError(409, 'Berkas yang sudah diterima tidak dapat diganti atau diunggah ulang.');
        }
        return application;
      };

      await dbStore.withSql(({ db }) => validate(db, false));
      let stored: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>>;
      try {
        stored = await storageAdapter.savePrivateFile({ folder: 'documents', originalName: originalName as string, mimeType: mimeType as string, base64Data: base64Data as string, maxBytes: 5 * 1024 * 1024 });
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Gagal menyimpan dokumen.');
      }

      const result = await runWorkflow(async (tx) => {
        const application = await validate(tx, true);
        const customer = await findCustomerById(tx, application.customerId, { includeDeleted: true });
        const now = new Date().toISOString();
        const document: DocumentRecord = {
          id: makeId('doc'),
          applicationId: application.id,
          customerId: application.customerId,
          uploadedByUserId: req.session!.userId,
          category: category as DocumentCategory,
          description: descriptionText.slice(0, 500),
          originalName: buildDocumentFileName(category as DocumentCategory, customer?.name || application.applicantName, stored.mimeType, originalName as string, descriptionText),
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          storageKey: stored.storageKey,
          status: 'TERVERIFIKASI',
          reviewNote: `Dokumen diunggah oleh ${req.session!.role === 'ADMIN' ? 'Admin' : 'Marketing PJ'} dan dinyatakan lengkap.`,
          verifiedByUserId: req.session!.userId,
          verifiedByName: req.session!.name,
          verifiedAt: now,
          revisionNumber: await nextRevisionNumber(tx, application.id, category as DocumentCategory),
          createdAt: now,
          updatedAt: now,
        };
        await insertDocument(tx, document);
        const notificationIds = await notifyStakeholders(
          tx, application, 'Dokumen Diunggah oleh Pegawai',
          `${category} untuk pengajuan ${application.applicationNumber} telah diunggah dan langsung dinyatakan lengkap.`,
          'DOKUMEN', '/admin/dashboard', now, req.session!.userId
        );
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'UPLOAD_VERIFIED_APPLICATION_DOCUMENT',
          entity: 'DocumentRecord',
          entityId: document.id,
          afterData: { category, applicationId: application.id, revisionNumber: document.revisionNumber },
        }));
        return { document, notificationIds, audit };
      });
      res.status(201).json({ document: result.document });
    })
  );

  // ---------------------------------------------------------------- Submit dokumen lengkap ke bank
  router.post(
    '/workflow/applications/:id/submit-documents',
    requireAuth, deps.elevateFor('manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['ADMIN', 'PEGAWAI', 'KONSUMEN']),
    handle(async (req, res) => {
      let unchanged = false;
      const result = await runWorkflow(async (tx) => {
        const application = await lockApplicationById(tx, req.params.id);
        if (!application) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
        const customer = await findCustomerById(tx, application.customerId);
        if (!customer) throw new HttpError(404, 'Konsumen pengajuan tidak ditemukan.');
        if (req.session!.role === 'KONSUMEN' && customer.userId !== req.session!.userId) {
          throw new HttpError(403, 'Anda hanya dapat submit dokumen pengajuan milik sendiri.');
        }
        if (req.session!.role === 'PEGAWAI') {
          const employee = await findEmployeeByUserId(tx, req.session!.userId);
          if (!employee || customer.employeeId !== employee.id) throw new HttpError(403, 'Marketing PJ hanya dapat mengelola pengajuan konsumen binaannya.');
        }
        if (application.stage === 'PENGAJUAN_KE_BANK') {
          // Idempoten: klik ganda tidak membuat riwayat/notifikasi ganda.
          unchanged = true;
          return { id: application.id };
        }
        if (application.stage !== 'SLIK_LOLOS') throw new HttpError(409, 'Submit dokumen hanya tersedia setelah konsumen lolos SLIK OJK.');
        const required = getRequiredCustomerDocumentCategories(customer.employmentType, customer.maritalStatus);
        const latestByCategory = new Map<DocumentCategory, DocumentRecord | null>();
        for (const category of required) latestByCategory.set(category, await latestDocument(tx, application.id, category));
        const incompleteCategories = required.filter((category) => latestByCategory.get(category)?.status !== 'TERVERIFIKASI');
        if (incompleteCategories.length > 0) {
          throw new HttpError(409, `Dokumen wajib belum lengkap atau belum diterima: ${incompleteCategories.join(', ')}.`, { incompleteCategories });
        }

        const now = new Date().toISOString();
        const documentsSnapshot = required.flatMap((category) => {
          const document = latestByCategory.get(category);
          return document ? [{ documentId: document.id, category, revisionNumber: document.revisionNumber, status: document.status, originalName: document.originalName }] : [];
        });
        await updateApplication(tx, application.id, { stage: 'PENGAJUAN_KE_BANK', documentsSubmittedAt: now, documentsSubmittedByUserId: req.session!.userId, documentsSnapshot }, now);
        await insertHistory(tx, {
          applicationId: application.id, stage: 'PENGAJUAN_KE_BANK', note: `Dokumen lengkap disubmit oleh ${req.session!.name}.`,
          changedByUserId: req.session!.userId, changedByName: req.session!.name, createdAt: now,
        });
        const notificationIds = await notifyStakeholders(
          tx, application, 'Dokumen Lengkap Diajukan ke Bank',
          `Dokumen pengajuan ${application.applicationNumber} telah dinyatakan lengkap dan diajukan ke bank.`,
          'PENGAJUAN', req.session!.role === 'KONSUMEN' ? '/konsumen/progres' : '/admin/dashboard', now
        );
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'SUBMIT_COMPLETE_APPLICATION_DOCUMENTS',
          entity: 'Application',
          entityId: application.id,
          afterData: { stage: 'PENGAJUAN_KE_BANK', documentsSubmittedAt: now, documentsSnapshot },
        }));
        return { id: application.id, notificationIds, audit };
      });
      const application = await dbStore.withSql(({ db }) => findApplicationById(db, result.id));
      res.json(unchanged ? { application, unchanged: true } : { application });
    })
  );

  // ---------------------------------------------------------------- Verifikasi dokumen konsumen
  router.put(
    '/admin/documents/:id/verify',
    requireAuth, deps.elevateFor('manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['ADMIN', 'PEGAWAI']),
    handle(async (req, res) => {
      const result = await runWorkflow(async (tx) => {
        const document = await lockDocumentById(tx, req.params.id);
        if (!document) throw new HttpError(404, 'Dokumen tidak ditemukan.');
        if (document.status === 'TERVERIFIKASI') throw new HttpError(409, 'Dokumen yang sudah diterima tidak dapat diubah.');
        const { status, reviewNote } = (req.body || {}) as { status?: unknown; reviewNote?: unknown };
        if (status !== 'TERVERIFIKASI' && status !== 'PERLU_REVISI') throw new HttpError(400, 'Status verifikasi dokumen tidak valid.');
        const note = typeof reviewNote === 'string' ? reviewNote.trim().slice(0, 500) : '';
        if (status === 'PERLU_REVISI' && note.length < 5) throw new HttpError(400, 'Keterangan penolakan dokumen minimal 5 karakter.');
        const application = await findApplicationById(tx, document.applicationId);
        if (req.session!.role === 'PEGAWAI') {
          const employee = await findEmployeeByUserId(tx, req.session!.userId);
          if (!employee || employee.id !== application?.employeeId) throw new HttpError(403, 'Dokumen hanya dapat diverifikasi Marketing PJ konsumen.');
        }
        const now = new Date().toISOString();
        await tx.query(
          `UPDATE hck_documents SET status = $2, review_note = $3, updated_at = $4, verified_by_user_id = $5, verified_by_name = $6, verified_at = $4 WHERE id = $1`,
          [document.id, status, note, now, req.session!.userId, req.session!.name]
        );
        const notificationIds = application
          ? await notifyStakeholders(
              tx, application, status === 'TERVERIFIKASI' ? 'Dokumen Diterima' : 'Dokumen Perlu Revisi',
              `Dokumen ${document.category} (${document.originalName}) berstatus ${status.replace(/_/g, ' ')}.${note ? ` Alasan: ${note}` : ''}`,
              'DOKUMEN', '/admin/dashboard', now, req.session!.userId
            )
          : [];
        const audit = await insertAudit(tx, auditFor(req, {
          action: status === 'TERVERIFIKASI' ? 'VERIFY_DOCUMENT_APPROVED' : 'VERIFY_DOCUMENT_REJECTED',
          entity: 'DocumentRecord',
          entityId: document.id,
          beforeData: { status: document.status, reviewNote: document.reviewNote },
          afterData: { status, reviewNote: note, applicationId: document.applicationId },
        }));
        return { id: document.id, notificationIds, audit };
      });
      res.json({ document: (await dbStore.withSql(({ db }) => selectRows(db, 'hck_documents', { where: 'id = $1', params: [result.id] })))[0] });
    })
  );

  // ---------------------------------------------------------------- Pembatalan pengajuan (konsumen / Marketing PJ / Admin)
  router.put(
    '/workflow/applications/:id/cancel',
    requireAuth, deps.elevateFor('manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['ADMIN', 'PEGAWAI', 'KONSUMEN']),
    handle(async (req, res) => {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      const result = await runWorkflow(async (tx) => {
        const application = await lockApplicationById(tx, req.params.id);
        if (!application) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
        if (reason.length < 5 || reason.length > 500) throw new HttpError(400, 'Alasan pembatalan wajib diisi (5–500 karakter).');
        if (application.stage === 'DIBATALKAN') throw new HttpError(409, 'Pengajuan ini sudah dibatalkan.');
        const customer = await findCustomerById(tx, application.customerId);
        if (!customer) throw new HttpError(404, 'Konsumen pengajuan tidak ditemukan.');
        const role = req.session!.role;
        if (role === 'KONSUMEN' && customer.userId !== req.session!.userId) {
          throw new HttpError(403, 'Anda hanya dapat membatalkan pengajuan milik sendiri.');
        }
        if (role === 'PEGAWAI') {
          const employee = await findEmployeeByUserId(tx, req.session!.userId);
          if (!employee || customer.employeeId !== employee.id) throw new HttpError(403, 'Marketing PJ hanya dapat membatalkan pengajuan konsumen binaannya.');
        }
        if (isAkadLockedStage(application.stage)) throw new HttpError(409, 'Pengajuan yang sudah akad tidak dapat dibatalkan.');
        if (STAGES_AFTER_SLIK_PASSED.includes(application.stage) && role !== 'ADMIN') {
          throw new HttpError(403, 'Setelah SLIK OJK lolos, pembatalan hanya dapat dilakukan Admin.');
        }
        if (role !== 'ADMIN' && !['PENGAJUAN_DITERIMA', 'MENUNGGU_SLIK_OJK'].includes(application.stage)) {
          throw new HttpError(409, 'Pengajuan ini sudah tidak berada pada tahap yang dapat dibatalkan oleh pengguna.');
        }

        const now = new Date().toISOString();
        await updateApplication(tx, application.id, {
          stage: 'DIBATALKAN',
          cancellationReason: reason,
          cancelledByUserId: req.session!.userId,
          cancelledByName: req.session!.name,
          cancelledAt: now,
        }, now);
        await releaseApplicationUnit(tx, application, now);
        const cancelledSales = await cancelSalesForApplication(tx, application.id, now);
        await insertHistory(tx, {
          applicationId: application.id, stage: 'DIBATALKAN',
          note: `Alasan pembatalan: ${reason}${cancelledSales.length > 0 ? ' · Penjualan dibatalkan: DP tidak dikembalikan (tetap pemasukan), sisa piutang dihapus.' : ''}`,
          changedByUserId: req.session!.userId, changedByName: req.session!.name, createdAt: now,
        });
        const notificationIds = await notifyStakeholders(
          tx, application, 'Pengajuan Unit Dibatalkan',
          `${application.applicationNumber} dibatalkan oleh ${req.session!.name}. Alasan: ${reason}`,
          'PENGAJUAN', role === 'KONSUMEN' ? '/konsumen/progres' : '/admin/dashboard', now
        );
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'CANCEL_HOUSE_APPLICATION',
          entity: 'Application',
          entityId: application.id,
          beforeData: { stage: application.stage, bankApprovalStatus: application.bankApprovalStatus },
          afterData: { stage: 'DIBATALKAN', cancellationReason: reason, cancelledByUserId: req.session!.userId, cancelledAt: now },
        }));
        return { id: application.id, notificationIds, audit };
      });
      res.json({ application: await dbStore.withSql(({ db }) => findApplicationById(db, result.id)) });
    })
  );

  // ---------------------------------------------------------------- Ubah tahap (Marketing PJ maju satu tahap; Admin boleh koreksi)
  router.put(
    '/admin/applications/:id/stage',
    requireAuth, deps.elevateFor('manage_applications'), deps.requirePegawaiPermission('view_own_customers'), requireRole(['ADMIN', 'PEGAWAI']),
    handle(async (req, res) => {
      // Field opsional yang dikirim sebagai string kosong dianggap tidak diisi.
      const body = { ...(req.body || {}) } as Record<string, unknown>;
      for (const key of ['bankName', 'note', 'sp3kDate', 'sp3kNote', 'akadDate', 'akadNote', 'employeeId']) {
        if (typeof body[key] === 'string' && !(body[key] as string).trim()) delete body[key];
      }
      const { stage, bankApprovalStatus, bankName, note, employeeId, sp3kDate, sp3kNote, akadDate, akadNote } = body as {
        stage: ApplicationStage;
        bankApprovalStatus?: Application['bankApprovalStatus'];
        bankName?: string;
        note?: string;
        employeeId?: string;
        sp3kDate?: string;
        sp3kNote?: string;
        akadDate?: string;
        akadNote?: string;
      };
      const changeNote = typeof note === 'string' ? note.trim().slice(0, 500) : '';
      const role = req.session!.role;

      // Validasi bentuk data (tanpa database).
      if (!Object.prototype.hasOwnProperty.call(APPLICATION_STAGE_LABELS, stage)) throw new HttpError(400, 'Tahap pengajuan tidak valid.');
      if (sp3kDate !== undefined && !isValidDateOnly(sp3kDate)) throw new HttpError(400, 'Tanggal SP3K harus menggunakan format tanggal yang valid.');
      if (akadDate !== undefined && !isValidDateOnly(akadDate)) throw new HttpError(400, 'Tanggal akad harus menggunakan format tanggal yang valid.');
      if ([sp3kNote, akadNote].some((value) => value !== undefined && (typeof value !== 'string' || value.trim().length > 500))) {
        throw new HttpError(400, 'Catatan tahap maksimal 500 karakter.');
      }
      if (bankApprovalStatus !== undefined && !BANK_STATUSES.includes(bankApprovalStatus)) throw new HttpError(400, 'Status persetujuan bank tidak valid.');

      // DP + bukti DP (form "Pengajuan KPR ke bank"): divalidasi & diunggah sebelum transaksi database.
      let downPayment: DownPaymentInput | null = null;
      let storedProof: { storageKey: string; originalName: string; mimeType: string } | null = null;
      if (stage === 'ANALISIS_BANK' && body.downPayment !== undefined && body.downPayment !== null) {
        const parsedDp = parseDownPaymentInput(body.downPayment);
        if (!parsedDp.ok) throw new HttpError(400, parsedDp.error);
        downPayment = parsedDp.value;
        const current = await dbStore.withSql(({ db }) => findApplicationById(db, req.params.id));
        if (!current) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
        if (current.stage !== 'PENGAJUAN_KE_BANK') throw new HttpError(409, 'DP hanya dapat dicatat pada tahap Pengajuan KPR ke bank.');
        try {
          const saved = await storageAdapter.savePrivateFile({
            folder: 'down-payment-proofs',
            originalName: downPayment.proof.originalName,
            mimeType: downPayment.proof.mimeType,
            base64Data: downPayment.proof.base64Data,
            maxBytes: 5 * 1024 * 1024,
          });
          storedProof = { storageKey: saved.storageKey, originalName: downPayment.proof.originalName, mimeType: saved.mimeType };
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'Gagal menyimpan bukti DP.');
        }
      }

      let unchanged = false;
      let downPaymentResult: { saleNumber: string; transactionId: string; verified: boolean } | null = null;
      let handoverResult: { saleNumber: string; amount: number; transactionId?: string } | null = null;
      let handoverReverted = 0;
      const execute = () => runWorkflow(async (tx) => {
        const app = await lockApplicationById(tx, req.params.id);
        if (!app) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
        if (stage === 'DIBATALKAN' && role !== 'ADMIN') throw new HttpError(403, 'Hanya Admin yang dapat membatalkan pengajuan.');
        if (['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS'].includes(stage) && stage !== app.stage) {
          throw new HttpError(409, 'Gunakan tindakan persetujuan atau hasil SLIK untuk mengubah status ini.');
        }
        await assertMarketingOwner(tx, req, app.employeeId, 'Pengajuan hanya dapat ditangani Marketing PJ konsumen.');
        if (employeeId !== undefined && role === 'ADMIN') {
          const target = await findEmployeeById(tx, employeeId);
          if (!target || !isEligiblePj(target)) throw new HttpError(400, 'Marketing PJ yang dipilih tidak valid atau tidak aktif.');
        }

        const nextBankStatus = bankApprovalStatus ?? app.bankApprovalStatus;
        if (stage === app.stage && nextBankStatus === app.bankApprovalStatus) {
          unchanged = true;
          return { id: app.id };
        }
        const currentStageIndex = APPLICATION_STAGE_ORDER.indexOf(app.stage);
        const nextStageIndex = APPLICATION_STAGE_ORDER.indexOf(stage);
        const isAdminCorrection = role === 'ADMIN' && (
          stage === 'DIBATALKAN'
          || (stage !== app.stage && (currentStageIndex < 0 || nextStageIndex < 0 || nextStageIndex <= currentStageIndex || nextStageIndex > currentStageIndex + 1))
          || (nextBankStatus !== app.bankApprovalStatus && BANK_STATUSES.indexOf(nextBankStatus) < BANK_STATUSES.indexOf(app.bankApprovalStatus))
        );
        if (isAdminCorrection && changeNote.length < 5) throw new HttpError(400, 'Alasan koreksi atau pembatalan wajib diisi minimal 5 karakter.');
        if (isAdminCorrection && stage === 'DIBATALKAN' && app.stage === 'DIBATALKAN') throw new HttpError(409, 'Pengajuan ini sudah dibatalkan.');
        if (stage === 'DIBATALKAN' && isAkadLockedStage(app.stage)) throw new HttpError(409, 'Pengajuan yang sudah akad tidak dapat dibatalkan.');
        const gate = canAdvanceToStage(stage, nextBankStatus, role);
        if (!gate.allowed && !isAdminCorrection) throw new HttpError(400, gate.reason || 'Tahap pengajuan tidak dapat diproses.');

        let documentsSnapshot: Application['documentsSnapshot'] | undefined;
        if (stage === 'PENGAJUAN_KE_BANK') {
          const customer = await findCustomerById(tx, app.customerId);
          const required = customer ? getRequiredCustomerDocumentCategories(customer.employmentType, customer.maritalStatus) : [];
          const latest = new Map<DocumentCategory, DocumentRecord | null>();
          for (const category of required) latest.set(category, await latestDocument(tx, app.id, category));
          const complete = Boolean(customer) && required.every((category) => latest.get(category)?.status === 'TERVERIFIKASI');
          if ((!isAdminCorrection && app.stage !== 'SLIK_LOLOS') || !complete) {
            throw new HttpError(409, 'Semua dokumen wajib harus berstatus diterima sebelum pengajuan ke bank.');
          }
          documentsSnapshot = required.flatMap((category) => {
            const document = latest.get(category);
            return document
              ? [{ documentId: document.id, category, revisionNumber: document.revisionNumber, status: document.status, originalName: document.originalName }]
              : [];
          });
        }
        if (!isAdminCorrection) {
          if (stage === 'ANALISIS_BANK' && app.stage !== 'PENGAJUAN_KE_BANK') throw new HttpError(409, 'Analisis bank hanya dapat dimulai setelah dokumen diajukan ke bank.');
          if (stage === 'SP3K' && (app.stage !== 'MENUNGGU_PERSETUJUAN' || nextBankStatus !== 'DISETUJUI')) throw new HttpError(409, 'SP3K hanya dapat diproses setelah persetujuan KPR dari bank.');
          if (stage === 'AKAD' && (app.stage !== 'SP3K' || nextBankStatus !== 'DISETUJUI')) throw new HttpError(409, 'Akad hanya dapat dijadwalkan setelah SP3K dan persetujuan KPR.');
          if (stage === 'SERAH_TERIMA' && (app.stage !== 'AKAD' || nextBankStatus !== 'DISETUJUI')) throw new HttpError(409, 'Serah terima hanya dapat dilakukan setelah akad.');
          if (['PENGAJUAN_DITERIMA', 'PENGAJUAN_DITOLAK', 'MENUNGGU_SLIK_OJK', 'SLIK_TIDAK_LOLOS'].includes(app.stage) && stage !== app.stage) {
            throw new HttpError(409, 'Gunakan tindakan persetujuan atau hasil SLIK untuk mengubah tahap pengajuan ini.');
          }
          const expectedNextStage = WORKFLOW_NEXT_STAGE[app.stage];
          if (app.submissionSource && expectedNextStage && stage !== app.stage && stage !== expectedNextStage) {
            throw new HttpError(409, `Tahap berikutnya yang diizinkan adalah ${APPLICATION_STAGE_LABELS[expectedNextStage]}.`);
          }
        }

        // DP wajib sudah dikonfirmasi manajemen keuangan sebelum SP3K. Koreksi Admin (beralasan, tercatat di
        // audit) dikecualikan agar pengajuan lama tanpa DP tetap bisa dirapikan.
        const sp3kIndex = APPLICATION_STAGE_ORDER.indexOf('SP3K');
        if (!isAdminCorrection && stage !== app.stage && nextStageIndex >= sp3kIndex && (currentStageIndex < 0 || currentStageIndex < sp3kIndex)) {
          const dpStatus = (await downPaymentStatusesForApplications(tx, [app.id])).get(app.id);
          const blocked = downPaymentBlockReason(dpStatus);
          if (blocked) throw new HttpError(409, blocked);
        }

        const now = new Date().toISOString();
        if (stage === 'ANALISIS_BANK' && app.stage === 'PENGAJUAN_KE_BANK') {
          if (downPayment && storedProof) {
            const verified = role === 'ADMIN';
            const recorded = await recordDownPayment(tx, {
              application: app, amount: downPayment.amount, proof: storedProof, verified, actorUserId: req.session!.userId, now,
            });
            downPaymentResult = { saleNumber: recorded.sale.saleNumber, transactionId: recorded.transaction.id, verified };
          } else if (!await hasDownPaymentForApplication(tx, app.id)) {
            throw new HttpError(400, 'DP dan bukti DP wajib diisi sebelum memulai analisis bank.');
          }
        }
        // Serah terima = lunas: sisa piutang → pemasukan, penjualan SELESAI, unit TERJUAL. Koreksi mundur membatalkannya.
        if (stage === 'SERAH_TERIMA' && app.stage !== 'SERAH_TERIMA') {
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(now));
          const settled = await settleSaleOnHandover(tx, { application: app, actorUserId: req.session!.userId, now, today });
          handoverResult = { saleNumber: settled.sale.saleNumber, amount: settled.amount, transactionId: settled.transactionId };
        } else if (app.stage === 'SERAH_TERIMA' && stage !== 'SERAH_TERIMA') {
          handoverReverted = await revertHandoverSettlement(tx, app.id, now);
        }
        const newEmployeeId = employeeId && role === 'ADMIN' ? employeeId : undefined;
        await updateApplication(tx, app.id, {
          stage,
          bankApprovalStatus: nextBankStatus,
          ...(typeof bankName === 'string' ? { bankName: bankName.trim().slice(0, 120) } : {}),
          ...(sp3kDate !== undefined ? { sp3kDate } : {}),
          ...(sp3kNote !== undefined ? { sp3kNote: sp3kNote.trim() } : {}),
          ...(akadDate !== undefined ? { akadDate } : {}),
          ...(akadNote !== undefined ? { akadNote: akadNote.trim() } : {}),
          ...(newEmployeeId ? { employeeId: newEmployeeId } : {}),
          ...(stage === 'DIBATALKAN'
            ? { cancellationReason: changeNote, cancelledByUserId: req.session!.userId, cancelledByName: req.session!.name, cancelledAt: now }
            : {}),
          ...(documentsSnapshot ? { documentsSubmittedAt: now, documentsSubmittedByUserId: req.session!.userId, documentsSnapshot } : {}),
        }, now);
        if (stage === 'DIBATALKAN') await releaseApplicationUnit(tx, app, now);
        const cancelledSales = stage === 'DIBATALKAN' ? await cancelSalesForApplication(tx, app.id, now) : [];
        const historyNote = [
          changeNote,
          cancelledSales.length > 0 ? 'Penjualan dibatalkan: DP tidak dikembalikan (tetap pemasukan), sisa piutang dihapus.' : '',
          downPaymentResult ? `DP Rp ${downPayment!.amount.toLocaleString('id-ID')} dicatat (${downPaymentResult.saleNumber})${downPaymentResult.verified ? '' : ' · menunggu verifikasi Admin'}` : '',
          handoverResult ? `Pembayaran lunas: pelunasan Rp ${handoverResult.amount.toLocaleString('id-ID')} dicatat sebagai pemasukan (${handoverResult.saleNumber}); unit terjual.` : '',
          handoverReverted > 0 ? `Pelunasan serah terima Rp ${handoverReverted.toLocaleString('id-ID')} dibatalkan karena koreksi tahap.` : '',
          stage === 'SP3K' && sp3kDate ? `Tanggal SP3K: ${sp3kDate}` : '',
          stage === 'SP3K' && sp3kNote ? `Catatan SP3K: ${sp3kNote.trim()}` : '',
          stage === 'AKAD' && akadDate ? `Tanggal akad: ${akadDate}` : '',
          stage === 'AKAD' && akadNote ? `Catatan akad: ${akadNote.trim()}` : '',
        ].filter(Boolean).join(' · ') || `Status diperbarui ke tahap ${stage}.`;
        await insertHistory(tx, {
          applicationId: app.id, stage, note: historyNote, changedByUserId: req.session!.userId, changedByName: req.session!.name, createdAt: now,
        });
        // Notifikasi ke Marketing PJ terbaru (bisa berubah lewat koreksi Admin).
        const notificationIds = await notifyStakeholders(
          tx, { customerId: app.customerId, employeeId: newEmployeeId ?? app.employeeId },
          stage === 'DIBATALKAN' ? 'Pengajuan Rumah Dibatalkan' : stage === 'PENGAJUAN_KE_BANK' ? 'Dokumen Lengkap Diajukan ke Bank' : 'Pembaruan Progres Pengajuan',
          `Pengajuan ${app.applicationNumber} kini berada pada tahap: ${APPLICATION_STAGE_LABELS[stage]}.${changeNote ? ` Catatan: ${changeNote}` : ''}`,
          'PENGAJUAN', '/admin/dashboard', now, req.session!.userId
        );
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'UPDATE_APPLICATION_STAGE',
          entity: 'Application',
          entityId: app.id,
          beforeData: { stage: app.stage, bankApprovalStatus: app.bankApprovalStatus },
          afterData: {
            stage,
            bankApprovalStatus: nextBankStatus,
            bankName: typeof bankName === 'string' ? bankName.trim().slice(0, 120) : app.bankName,
            sp3kDate: sp3kDate ?? app.sp3kDate,
            akadDate: akadDate ?? app.akadDate,
            note: changeNote,
            ...(downPaymentResult ? { downPayment: downPayment!.amount, saleNumber: downPaymentResult.saleNumber } : {}),
            ...(handoverResult ? { handoverSettlement: handoverResult.amount, saleNumber: handoverResult.saleNumber } : {}),
            ...(handoverReverted > 0 ? { handoverSettlementReverted: handoverReverted } : {}),
          },
        }));
        return { id: app.id, notificationIds, audit };
      });
      // Nomor penjualan otomatis bentrok dengan penjualan lain yang dibuat bersamaan → ulangi.
      let result: Awaited<ReturnType<typeof execute>>;
      for (let tries = 0; ; tries += 1) {
        try {
          downPaymentResult = null;
          handoverResult = null;
          handoverReverted = 0;
          result = await execute();
          break;
        } catch (error) {
          if (tries < 2 && isUniqueViolation(error)) continue;
          throw error;
        }
      }

      const application = await dbStore.withSql(({ db }) => findApplicationById(db, result.id));
      if (unchanged) return res.json({ application, unchanged: true });
      // WhatsApp dikirim setelah commit: I/O lambat tidak boleh menahan kunci database.
      const whatsapp = application
        ? await dispatchWhatsappMessage(
            application.applicantPhone,
            `Halo ${application.applicantName}, progres pengajuan rumah ${application.applicationNumber} di PT Handayani Citra Khatulistiwa diperbarui ke tahap ${stage.replace(/_/g, ' ')}.`
          )
        : undefined;
      res.json({ application, whatsapp, downPayment: downPaymentResult, handover: handoverResult });
    })
  );

  // ---------------------------------------------------------------- Hapus dokumen oleh Admin (salah unggah)
  // Alasan wajib; metadata lengkap disimpan di audit log, berkas fisik TIDAK dihapus agar tetap dapat ditelusuri.
  router.delete(
    '/admin/documents/:id',
    requireAuth, ...deps.requireAdminPermission('manage_applications'),
    handle(async (req, res) => {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
      const result = await runWorkflow(async (tx) => {
        // Urutan kunci sama dengan operasi lain (pengajuan → dokumen) agar tidak terjadi deadlock.
        const { rows } = await tx.query('SELECT application_id FROM hck_documents WHERE id = $1', [req.params.id]);
        if (!rows[0]) throw new HttpError(404, 'Dokumen tidak ditemukan.');
        const application = rows[0].application_id ? await lockApplicationById(tx, String(rows[0].application_id)) : null;
        const document = await lockDocumentById(tx, req.params.id);
        if (!document) throw new HttpError(404, 'Dokumen tidak ditemukan.');
        if (reason.length < 5) throw new HttpError(400, 'Alasan menghapus dokumen wajib diisi minimal 5 karakter.');
        if (application && application.stage !== 'SLIK_LOLOS') {
          throw new HttpError(409, 'Dokumen hanya dapat dihapus selama pengajuan berada pada tahap Lolos SLIK OJK (sebelum dokumen disubmit).');
        }
        const now = new Date().toISOString();
        await tx.query('DELETE FROM hck_documents WHERE id = $1', [document.id]);
        let notificationIds: string[] = [];
        if (application) {
          await tx.query('UPDATE hck_applications SET updated_at = $2 WHERE id = $1', [application.id, now]);
          notificationIds = await notifyStakeholders(
            tx, application, 'Dokumen Dihapus oleh Admin',
            `Berkas ${document.originalName} (${document.category}) pada pengajuan ${application.applicationNumber} dihapus. Alasan: ${reason}. Silakan unggah ulang bila diperlukan.`,
            'DOKUMEN', '/konsumen/dokumen', now, req.session!.userId
          );
        }
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'DELETE_DOCUMENT',
          entity: 'DocumentRecord',
          entityId: document.id,
          beforeData: { ...document },
          afterData: { reason },
        }));
        return { id: document.id, notificationIds, audit };
      });
      res.json({ deletedId: result.id });
    })
  );
}
