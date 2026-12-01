import type { RequestHandler, Router } from 'express';
import { dbStore, makeId } from '../store.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { runSqlWrite } from './sql-runner.ts';
import { findEmployeeByUserId, findUserById, insertAudit, isUniqueViolation } from '../repositories/accounts.ts';
import { insertNotifications, type NotificationDraft } from '../repositories/crm.ts';
import { insertFinancialTransaction } from '../repositories/finance.ts';
import { insertFinanceRequestRow, selectRows } from '../neon-store.ts';
import { FINANCE_REQUEST_TOP_LABELS, OTHER_EXPENSE_CATEGORY, financeRequestDocumentName, roundCurrency } from '../../src/shared/domain.ts';
import { resolveEffectivePermissions } from '../../src/shared/permissions.ts';
import type { FinanceRequest, FinanceRequestTop, FinancialCategory, FinancialTransaction } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Pengajuan keuangan pegawai.
 * - Pegawai berizin `submit_finance_request` (dan Admin) mengajukan; nama, jabatan & tanggal diisi server.
 * - Daftar & dokumen hanya untuk pengaju sendiri, Admin, dan pemegang izin `manage_finance`.
 * - Keuangan menyetujui/menolak (alasan wajib), tidak boleh memutus pengajuannya sendiri.
 * - CASH disetujui → dicairkan (bukti wajib) → PENGELUARAN. KREDIT disetujui → hutang → dilunasi (bukti wajib) → PENGELUARAN.
 */

export interface FinanceRequestRouteDeps {
  elevateFor: (...permissions: string[]) => RequestHandler;
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
  requirePegawaiPermission: (permission: string) => RequestHandler;
}

const MAX_AMOUNT = 1_000_000_000_000;
const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
const PROOF_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
/** Kategori pengeluaran sistem yang tidak boleh dipilih pegawai. */
const SYSTEM_EXPENSE_CATEGORIES = ['fcat-out-4'];
export const OTHER_CATEGORY_OPTION = 'LAINNYA';

/** Tanggal hari ini di zona Asia/Jakarta (YYYY-MM-DD). */
export function jakartaToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now);
}

function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

type Upload = { originalName: string; mimeType: string; base64Data: string };
function parseUpload(raw: unknown, allowed: string[], label: string): Upload {
  const body = (raw || {}) as Record<string, unknown>;
  const originalName = typeof body.originalName === 'string' ? body.originalName.trim().slice(0, 200) : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase() : '';
  const base64Data = typeof body.base64Data === 'string' ? body.base64Data : '';
  if (!originalName || !mimeType || !base64Data) throw new HttpError(400, `${label} wajib diunggah.`);
  if (!allowed.includes(mimeType)) {
    throw new HttpError(400, allowed.length === 1 ? `${label} harus berupa PDF.` : `${label} harus berupa PDF, JPG, atau PNG.`);
  }
  return { originalName, mimeType, base64Data };
}

async function saveUpload(folder: string, upload: Upload, label: string) {
  try {
    return await storageAdapter.savePrivateFile({ folder, ...upload, maxBytes: DOCUMENT_MAX_BYTES });
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? `${label}: ${error.message}` : `Gagal menyimpan ${label.toLowerCase()}.`);
  }
}

/** Kategori pengeluaran yang boleh dipilih pengaju. */
export async function listRequestCategories(db: SqlExecutor): Promise<FinancialCategory[]> {
  const rows = await selectRows(db, 'hck_financial_categories', { where: "type = 'PENGELUARAN'", orderBy: 'id ASC' });
  return rows.filter((category) => !SYSTEM_EXPENSE_CATEGORIES.includes(category.id) && category.id !== OTHER_EXPENSE_CATEGORY.id);
}

interface RequestInput {
  amount: number;
  top: FinanceRequestTop;
  categoryId: string;
  categoryName: string;
  description: string;
}

async function parseRequestInput(db: SqlExecutor, raw: Record<string, unknown>): Promise<RequestInput> {
  const amount = typeof raw.amount === 'number' ? raw.amount : Number(raw.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'Jumlah pengajuan wajib diisi dan harus lebih dari Rp 0.');
  if (amount > MAX_AMOUNT) throw new HttpError(400, 'Jumlah pengajuan terlalu besar.');
  if (raw.top !== 'CASH' && raw.top !== 'KREDIT') throw new HttpError(400, 'Pilih TOP: Cash atau Kredit.');
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  if (description.length < 5 || description.length > 500) throw new HttpError(400, 'Keterangan/tujuan wajib diisi (5–500 karakter).');

  const categoryId = typeof raw.categoryId === 'string' ? raw.categoryId : '';
  if (categoryId === OTHER_CATEGORY_OPTION) {
    const other = typeof raw.categoryOther === 'string' ? raw.categoryOther.trim() : '';
    if (other.length < 3 || other.length > 80) throw new HttpError(400, 'Tulis nama kategori lainnya (3–80 karakter).');
    return { amount: roundCurrency(amount), top: raw.top, categoryId: OTHER_EXPENSE_CATEGORY.id, categoryName: other, description };
  }
  const category = (await listRequestCategories(db)).find((entry) => entry.id === categoryId);
  if (!category) throw new HttpError(400, 'Pilih kategori pengajuan.');
  return { amount: roundCurrency(amount), top: raw.top, categoryId: category.id, categoryName: category.name, description };
}

/** Nomor pengajuan berikutnya (PK-YYYY-0001). Keunikan akhir dijamin UNIQUE di database. */
async function nextRequestNumber(tx: SqlExecutor, year: string): Promise<string> {
  const prefix = `PK-${year}-`;
  const { rows } = await tx.query<{ max_seq: string | null }>(
    `SELECT MAX(CASE WHEN request_number ~ $1::text THEN substring(request_number from $2::int)::int END)::text AS max_seq
     FROM hck_finance_requests`,
    [`^${prefix}[0-9]+$`, prefix.length + 1]
  );
  return `${prefix}${String(Number(rows[0]?.max_seq || 0) + 1).padStart(4, '0')}`;
}

async function findRequest(db: SqlExecutor, id: string, lock = false): Promise<FinanceRequest | null> {
  const [row] = await selectRows(db, 'hck_finance_requests', { where: 'id = $1', params: [id], forUpdate: lock });
  return row ?? null;
}

/** Pengguna aktif yang memegang izin Kelola Keuangan (Admin + pegawai berizin). */
async function financeApproverUserIds(db: SqlExecutor, excludeUserId: string): Promise<string[]> {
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
      return Boolean(employee) && resolveEffectivePermissions('PEGAWAI', pegawaiRole, employee?.permissions).includes('manage_finance');
    })
    .map((user) => user.id);
}

/** Nama dokumen selalu mengikuti data terkini (juga untuk pengajuan lama sebelum penamaan otomatis). */
const withDocumentName = (request: FinanceRequest): FinanceRequest => ({ ...request, documentOriginalName: financeRequestDocumentName(request) });

/** Content-Disposition dengan nama berkas aman (ASCII fallback + UTF-8 RFC 5987). */
function contentDisposition(fileName: string): string {
  const ascii = fileName.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'dokumen.pdf';
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

const formatRp = (amount: number) => `Rp ${amount.toLocaleString('id-ID')}`;

export function registerFinanceRequestRoutes(router: Router, deps: FinanceRequestRouteDeps): void {
  const submitter = [requireAuth, requireRole(['ADMIN', 'PEGAWAI']), deps.requirePegawaiPermission('submit_finance_request')];

  // ---------------------------------------------------------------- Pengaju: daftar milik sendiri + profil form
  router.get('/finance-requests/mine', ...submitter, handle(async (req, res) => {
    const result = await dbStore.withSql(async ({ db }) => {
      const user = await findUserById(db, req.session!.userId);
      const employee = await findEmployeeByUserId(db, req.session!.userId);
      return {
        requester: {
          name: user?.name || req.session!.name,
          position: employee?.position || (req.session!.role === 'ADMIN' ? 'Administrator' : 'Pegawai'),
          today: jakartaToday(),
        },
        categories: (await listRequestCategories(db)).map(({ id, name }) => ({ id, name })),
        requests: (await selectRows(db, 'hck_finance_requests', {
          where: 'requester_user_id = $1', params: [req.session!.userId], orderBy: 'created_at DESC',
        })).map(withDocumentName),
      };
    });
    res.json(result);
  }));

  // ---------------------------------------------------------------- Pengaju: buat pengajuan
  router.post('/finance-requests', ...submitter, handle(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const input = await dbStore.withSql(({ db }) => parseRequestInput(db, body));
    const upload = parseUpload(body.document, ['application/pdf'], 'Dokumen permohonan');
    const stored = await saveUpload('finance-requests', upload, 'Dokumen permohonan');

    const attempt = () => runSqlWrite(async (tx) => {
      const user = await findUserById(tx, req.session!.userId);
      if (!user || !user.isActive) throw new HttpError(403, 'Akun tidak aktif.');
      const employee = await findEmployeeByUserId(tx, user.id);
      const now = new Date().toISOString();
      const requestDate = jakartaToday();
      const request: FinanceRequest = {
        id: makeId('fr'),
        requestNumber: await nextRequestNumber(tx, requestDate.slice(0, 4)),
        requesterUserId: user.id,
        requesterEmployeeId: employee?.id,
        requesterName: user.name,
        requesterPosition: employee?.position || (user.role === 'ADMIN' ? 'Administrator' : 'Pegawai'),
        requestDate,
        ...input,
        documentStorageKey: stored.storageKey,
        documentOriginalName: '',
        documentMimeType: stored.mimeType,
        status: 'MENUNGGU',
        createdAt: now,
        updatedAt: now,
      };
      request.documentOriginalName = financeRequestDocumentName(request);
      await insertFinanceRequestRow(tx, request);
      const recipients = await financeApproverUserIds(tx, user.id);
      await insertNotifications(tx, recipients.map((userId): NotificationDraft => ({
        userId,
        title: 'Pengajuan Keuangan Baru',
        message: `${request.requestNumber} · ${request.requesterName} mengajukan ${formatRp(request.amount)} (${FINANCE_REQUEST_TOP_LABELS[request.top]}) untuk ${request.categoryName}.`,
        category: 'KEUANGAN',
        link: '/admin/keuangan',
        createdAt: now,
      })));
      await insertAudit(tx, auditFor(req, {
        action: 'CREATE_FINANCE_REQUEST',
        entity: 'FinanceRequest',
        entityId: request.id,
        afterData: { requestNumber: request.requestNumber, amount: request.amount, top: request.top, category: request.categoryName },
      }));
      return request;
    });
    for (let tries = 0; ; tries += 1) {
      try {
        return res.status(201).json({ request: await attempt() });
      } catch (error) {
        if (tries < 2 && isUniqueViolation(error)) continue;
        throw error;
      }
    }
  }));

  // ---------------------------------------------------------------- Pengaju: edit selama MENUNGGU
  router.put('/finance-requests/:id', ...submitter, handle(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const input = await dbStore.withSql(({ db }) => parseRequestInput(db, body));
    const upload = body.document ? parseUpload(body.document, ['application/pdf'], 'Dokumen permohonan') : null;
    const existing = await dbStore.withSql(({ db }) => findRequest(db, req.params.id));
    if (!existing || existing.requesterUserId !== req.session!.userId) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
    if (existing.status !== 'MENUNGGU') throw new HttpError(409, 'Pengajuan yang sudah diproses tidak dapat diedit.');
    const stored = upload ? await saveUpload('finance-requests', upload, 'Dokumen permohonan') : null;

    const request = await runSqlWrite(async (tx) => {
      const current = await findRequest(tx, req.params.id, true);
      if (!current || current.requesterUserId !== req.session!.userId) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
      if (current.status !== 'MENUNGGU') throw new HttpError(409, 'Pengajuan yang sudah diproses tidak dapat diedit.');
      const now = new Date().toISOString();
      const next: FinanceRequest = {
        ...current,
        ...input,
        ...(stored ? { documentStorageKey: stored.storageKey, documentMimeType: stored.mimeType } : {}),
        updatedAt: now,
      };
      // Kategori/TOP bisa berubah saat edit → nama dokumen ikut diperbarui.
      next.documentOriginalName = financeRequestDocumentName(next);
      await tx.query(
        `UPDATE hck_finance_requests SET amount = $2, top = $3, category_id = $4, category_name = $5, description = $6,
           document_storage_key = $7, document_original_name = $8, document_mime_type = $9, updated_at = $10
         WHERE id = $1`,
        [next.id, next.amount, next.top, next.categoryId, next.categoryName, next.description,
          next.documentStorageKey, next.documentOriginalName, next.documentMimeType, now]
      );
      await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_FINANCE_REQUEST',
        entity: 'FinanceRequest',
        entityId: next.id,
        beforeData: { amount: current.amount, top: current.top, category: current.categoryName, description: current.description },
        afterData: { amount: next.amount, top: next.top, category: next.categoryName, description: next.description, documentReplaced: Boolean(stored) },
      }));
      return next;
    });
    res.json({ request: withDocumentName(request) });
  }));

  // ---------------------------------------------------------------- Dokumen & bukti: pengaju sendiri atau keuangan/Admin
  const serveFile = (pick: (request: FinanceRequest) => { key?: string; label: string; fileName?: string }) =>
    handle(async (req: AuthedRequest, res) => {
      const request = await dbStore.withSql(({ db }) => findRequest(db, req.params.id));
      const allowed = Boolean(request) && (req.session!.role === 'ADMIN' || request!.requesterUserId === req.session!.userId);
      if (!request || !allowed) throw new HttpError(404, 'Dokumen tidak ditemukan.');
      const { key, label, fileName } = pick(request);
      if (!key) throw new HttpError(404, `${label} tidak ditemukan.`);
      const file = await storageAdapter.readPrivateFile(key);
      if (!file) throw new HttpError(404, `Berkas ${label.toLowerCase()} tidak tersedia.`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', fileName ? contentDisposition(fileName) : 'inline');
      res.type(file.mimeType).send(file.buffer);
    });
  const viewer = [requireAuth, deps.elevateFor('manage_finance'), requireRole(['ADMIN', 'PEGAWAI'])];
  router.get('/finance-requests/:id/document', ...viewer, serveFile((r) => ({ key: r.documentStorageKey, label: 'Dokumen permohonan', fileName: financeRequestDocumentName(r) })));
  router.get('/finance-requests/:id/settlement-proof', ...viewer, serveFile((r) => ({ key: r.settlementProofStorageKey, label: 'Bukti pembayaran' })));

  // ---------------------------------------------------------------- Keuangan: semua pengajuan
  router.get('/admin/finance-requests', requireAuth, ...deps.requireAdminPermission('manage_finance'), handle(async (_req, res) => {
    const requests = (await dbStore.withSql(({ db }) => selectRows(db, 'hck_finance_requests', { orderBy: 'created_at DESC' }))).map(withDocumentName);
    res.json({ requests });
  }));

  // ---------------------------------------------------------------- Keuangan: setujui / tolak
  router.put('/admin/finance-requests/:id/decision', requireAuth, ...deps.requireAdminPermission('manage_finance'), handle(async (req, res) => {
    const decision = req.body?.decision;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (decision !== 'SETUJUI' && decision !== 'TOLAK') throw new HttpError(400, 'Keputusan harus SETUJUI atau TOLAK.');
    if (decision === 'TOLAK' && (reason.length < 5 || reason.length > 500)) throw new HttpError(400, 'Alasan penolakan wajib diisi (5–500 karakter).');

    const request = await runSqlWrite(async (tx) => {
      const current = await findRequest(tx, req.params.id, true);
      if (!current) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
      if (current.requesterUserId === req.session!.userId) throw new HttpError(403, 'Anda tidak dapat memutuskan pengajuan Anda sendiri.');
      if (current.status !== 'MENUNGGU') throw new HttpError(409, 'Pengajuan ini sudah diputuskan sebelumnya.');
      const now = new Date().toISOString();
      const status = decision === 'SETUJUI' ? 'DISETUJUI' : 'DITOLAK';
      await tx.query(
        `UPDATE hck_finance_requests SET status = $2, decided_by_user_id = $3, decided_by_name = $4, decided_at = $5,
           rejection_reason = $6, updated_at = $5 WHERE id = $1`,
        [current.id, status, req.session!.userId, req.session!.name, now, decision === 'TOLAK' ? reason : null]
      );
      const next: FinanceRequest = {
        ...current, status, decidedByUserId: req.session!.userId, decidedByName: req.session!.name, decidedAt: now,
        rejectionReason: decision === 'TOLAK' ? reason : undefined, updatedAt: now,
      };
      await insertNotifications(tx, [{
        userId: current.requesterUserId,
        title: status === 'DISETUJUI' ? 'Pengajuan Keuangan Disetujui' : 'Pengajuan Keuangan Ditolak',
        message: status === 'DISETUJUI'
          ? `${current.requestNumber} (${formatRp(current.amount)}) disetujui${current.top === 'CASH' ? ' dan menunggu pencairan.' : ' sebagai hutang (kredit).'}`
          : `${current.requestNumber} (${formatRp(current.amount)}) ditolak. Alasan: ${reason}`,
        category: 'KEUANGAN',
        link: '/pegawai/pengajuan-keuangan',
        createdAt: now,
      }]);
      await insertAudit(tx, auditFor(req, {
        action: status === 'DISETUJUI' ? 'APPROVE_FINANCE_REQUEST' : 'REJECT_FINANCE_REQUEST',
        entity: 'FinanceRequest',
        entityId: current.id,
        beforeData: { status: current.status },
        afterData: { status, reason: decision === 'TOLAK' ? reason : undefined, amount: current.amount, top: current.top },
      }));
      return next;
    });
    res.json({ request: withDocumentName(request) });
  }));

  // ---------------------------------------------------------------- Keuangan: cairkan (CASH) / lunasi (KREDIT) dengan bukti wajib
  router.post('/admin/finance-requests/:id/settle', requireAuth, ...deps.requireAdminPermission('manage_finance'), handle(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const settlementDate = body.settlementDate;
    if (!isValidDateOnly(settlementDate)) throw new HttpError(400, 'Tanggal pembayaran wajib diisi dengan format yang valid.');
    if (settlementDate > jakartaToday()) throw new HttpError(400, 'Tanggal pembayaran tidak boleh di masa depan.');
    const upload = parseUpload(body.proof, PROOF_MIME_TYPES, 'Bukti pembayaran');
    const precheck = await dbStore.withSql(({ db }) => findRequest(db, req.params.id));
    if (!precheck) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
    if (precheck.requesterUserId === req.session!.userId) throw new HttpError(403, 'Anda tidak dapat memproses pembayaran pengajuan Anda sendiri.');
    if (precheck.status !== 'DISETUJUI') throw new HttpError(409, 'Hanya pengajuan yang sudah disetujui dan belum dibayar yang dapat diproses.');
    const stored = await saveUpload('finance-request-proofs', upload, 'Bukti pembayaran');

    const request = await runSqlWrite(async (tx) => {
      const current = await findRequest(tx, req.params.id, true);
      if (!current) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
      if (current.requesterUserId === req.session!.userId) throw new HttpError(403, 'Anda tidak dapat memproses pembayaran pengajuan Anda sendiri.');
      if (current.status !== 'DISETUJUI') throw new HttpError(409, 'Pengajuan ini sudah dibayar atau belum disetujui.');
      const now = new Date().toISOString();
      if (current.categoryId === OTHER_EXPENSE_CATEGORY.id) {
        await tx.query(
          'INSERT INTO hck_financial_categories (id, name, type, description) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
          [OTHER_EXPENSE_CATEGORY.id, OTHER_EXPENSE_CATEGORY.name, OTHER_EXPENSE_CATEGORY.type, OTHER_EXPENSE_CATEGORY.description]
        );
      }
      const transaction: FinancialTransaction = {
        id: makeId('tx'),
        categoryId: current.categoryId,
        categoryName: current.categoryId === OTHER_EXPENSE_CATEGORY.id ? `${OTHER_EXPENSE_CATEGORY.name}: ${current.categoryName}` : current.categoryName,
        type: 'PENGELUARAN',
        amount: current.amount,
        transactionDate: settlementDate,
        description: `${current.requestNumber} · ${current.requesterName} · ${current.description}`.slice(0, 500),
        attachmentRef: '',
        proofStorageKey: stored.storageKey,
        proofOriginalName: upload.originalName,
        proofMimeType: stored.mimeType,
        verificationStatus: 'TERVERIFIKASI',
        createdByUserId: req.session!.userId,
        createdAt: now,
        updatedAt: now,
      };
      await insertFinancialTransaction(tx, transaction);
      const status = current.top === 'CASH' ? 'DICAIRKAN' : 'LUNAS';
      await tx.query(
        `UPDATE hck_finance_requests SET status = $2, settlement_date = $3, settlement_proof_storage_key = $4,
           settlement_proof_original_name = $5, settlement_proof_mime_type = $6, settled_by_user_id = $7, settled_by_name = $8,
           settled_at = $9, transaction_id = $10, updated_at = $9 WHERE id = $1`,
        [current.id, status, settlementDate, stored.storageKey, upload.originalName, stored.mimeType,
          req.session!.userId, req.session!.name, now, transaction.id]
      );
      await insertNotifications(tx, [{
        userId: current.requesterUserId,
        title: status === 'DICAIRKAN' ? 'Pengajuan Keuangan Dicairkan' : 'Kredit Pengajuan Dilunasi',
        message: `${current.requestNumber} (${formatRp(current.amount)}) ${status === 'DICAIRKAN' ? 'sudah dicairkan' : 'sudah dilunasi'} pada ${settlementDate}.`,
        category: 'KEUANGAN',
        link: '/pegawai/pengajuan-keuangan',
        createdAt: now,
      }]);
      await insertAudit(tx, auditFor(req, {
        action: status === 'DICAIRKAN' ? 'DISBURSE_FINANCE_REQUEST' : 'SETTLE_FINANCE_REQUEST',
        entity: 'FinanceRequest',
        entityId: current.id,
        beforeData: { status: current.status },
        afterData: { status, settlementDate, amount: current.amount, transactionId: transaction.id },
      }));
      return {
        ...current, status, settlementDate, settlementProofStorageKey: stored.storageKey, settlementProofOriginalName: upload.originalName,
        settlementProofMimeType: stored.mimeType, settledByUserId: req.session!.userId, settledByName: req.session!.name,
        settledAt: now, transactionId: transaction.id, updatedAt: now,
      } as FinanceRequest;
    });
    res.json({ request: withDocumentName(request) });
  }));
}
