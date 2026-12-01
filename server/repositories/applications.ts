import type { SqlExecutor } from '../db/sql.ts';
import { makeId } from '../store.ts';
import { mapApplicationRow, mapDocumentRow } from '../neon-store.ts';
import type { Application, ApplicationStage, DocumentCategory, DocumentRecord } from '../../src/shared/types.ts';

/**
 * Repository pengajuan & dokumen (Tahap 3 migrasi SQL).
 */

/** Tahap akhir: pengajuan tidak lagi aktif (boleh membuat pengajuan baru). */
export const CLOSED_APPLICATION_STAGES: readonly ApplicationStage[] = ['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'];

export async function findApplicationById(db: SqlExecutor, id: string): Promise<Application | null> {
  const { rows } = await db.query('SELECT * FROM hck_applications WHERE id = $1', [id]);
  return rows[0] ? mapApplicationRow(rows[0]) : null;
}

export async function lockApplicationById(tx: SqlExecutor, id: string): Promise<Application | null> {
  const { rows } = await tx.query('SELECT * FROM hck_applications WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapApplicationRow(rows[0]) : null;
}

export async function listApplicationsForCustomer(db: SqlExecutor, customerId: string): Promise<Application[]> {
  const { rows } = await db.query('SELECT * FROM hck_applications WHERE customer_id = $1 ORDER BY created_at DESC', [customerId]);
  return rows.map(mapApplicationRow);
}

/** Nomor pengajuan berikutnya untuk tahun berjalan (format HCK-YYYY-0001). Keunikan akhir dijamin UNIQUE di database. */
export async function nextApplicationNumber(tx: SqlExecutor, year = new Date().getFullYear()): Promise<string> {
  const prefix = `HCK-${year}-`;
  const { rows } = await tx.query<{ max_seq: string | null; total: string }>(
    `SELECT MAX(CASE WHEN application_number ~ $1::text THEN substring(application_number from $2::int)::int END)::text AS max_seq,
            COUNT(*)::text AS total
     FROM hck_applications`,
    [`^${prefix}[0-9]+$`, prefix.length + 1]
  );
  const next = Math.max(Number(rows[0]?.max_seq || 0), Number(rows[0]?.total || 0)) + 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

export async function insertApplication(tx: SqlExecutor, a: Application): Promise<void> {
  await tx.query(
    `INSERT INTO hck_applications (id, application_number, customer_id, employee_id, project_id, house_type_id, house_unit_id, stage, created_by_user_id, created_role, cancelled_by_user_id, cancelled_by_name, cancelled_at, cancellation_reason, bank_name, bank_approval_status, applicant_name, applicant_phone, applicant_email, occupation, monthly_income, additional_notes, submission_source, review_note, reviewed_by_user_id, reviewed_at, slik_outcome_note, slik_reviewed_by_user_id, slik_reviewed_at, documents_submitted_by_user_id, documents_submitted_at, documents_snapshot, sp3k_date, sp3k_note, akad_date, akad_note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32::jsonb, $33, $34, $35, $36, $37, $38)`,
    [
      a.id, a.applicationNumber, a.customerId, a.employeeId, a.projectId, a.houseTypeId, a.houseUnitId ?? null, a.stage,
      a.createdByUserId ?? null, a.createdRole ?? null, a.cancelledByUserId ?? null, a.cancelledByName ?? null, a.cancelledAt ?? null,
      a.cancellationReason ?? '', a.bankName ?? null, a.bankApprovalStatus, a.applicantName, a.applicantPhone, a.applicantEmail,
      a.occupation, a.monthlyIncome, a.additionalNotes, a.submissionSource ?? null, a.reviewNote ?? '', a.reviewedByUserId ?? null,
      a.reviewedAt ?? null, a.slikOutcomeNote ?? '', a.slikReviewedByUserId ?? null, a.slikReviewedAt ?? null,
      a.documentsSubmittedByUserId ?? null, a.documentsSubmittedAt ?? null, JSON.stringify(a.documentsSnapshot ?? []),
      a.sp3kDate ?? null, a.sp3kNote ?? null, a.akadDate ?? null, a.akadNote ?? null, a.createdAt, a.updatedAt,
    ]
  );
}

export async function insertDocument(tx: SqlExecutor, d: DocumentRecord): Promise<void> {
  await tx.query(
    `INSERT INTO hck_documents (id, application_id, customer_id, uploaded_by_user_id, category, original_name, mime_type, size_bytes, storage_key, status, review_note, description, verified_by_user_id, verified_by_name, verified_at, revision_number, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
    [
      d.id, d.applicationId, d.customerId, d.uploadedByUserId, d.category, d.originalName, d.mimeType, d.sizeBytes, d.storageKey,
      d.status, d.reviewNote, d.description ?? '', d.verifiedByUserId ?? null, d.verifiedByName ?? null, d.verifiedAt ?? null,
      d.revisionNumber, d.createdAt, d.updatedAt,
    ]
  );
}

/** Revisi terbaru untuk satu kategori dokumen pada sebuah pengajuan. */
export async function latestDocument(db: SqlExecutor, applicationId: string, category: DocumentCategory): Promise<DocumentRecord | null> {
  const { rows } = await db.query(
    'SELECT * FROM hck_documents WHERE application_id = $1 AND category = $2 ORDER BY revision_number DESC, updated_at DESC LIMIT 1',
    [applicationId, category]
  );
  return rows[0] ? mapDocumentRow(rows[0]) : null;
}

export async function nextRevisionNumber(db: SqlExecutor, applicationId: string, category: DocumentCategory): Promise<number> {
  const { rows } = await db.query<{ max_revision: string | null }>(
    'SELECT MAX(revision_number)::text AS max_revision FROM hck_documents WHERE application_id = $1 AND category = $2',
    [applicationId, category]
  );
  return Number(rows[0]?.max_revision || 0) + 1;
}

export async function insertHistory(
  tx: SqlExecutor,
  entry: { applicationId: string; stage: ApplicationStage; note: string; changedByUserId: string; changedByName: string; createdAt: string }
): Promise<string> {
  const id = makeId('hist');
  await tx.query(
    `INSERT INTO hck_application_histories (id, application_id, stage, note, changed_by_user_id, changed_by_name, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, entry.applicationId, entry.stage, entry.note, entry.changedByUserId, entry.changedByName, entry.createdAt]
  );
  return id;
}

/** Kolom pengajuan yang boleh diubah lewat updateApplication (camelCase domain → kolom SQL). */
const APPLICATION_COLUMNS = {
  stage: 'stage',
  employeeId: 'employee_id',
  reviewNote: 'review_note',
  reviewedByUserId: 'reviewed_by_user_id',
  reviewedAt: 'reviewed_at',
  slikOutcomeNote: 'slik_outcome_note',
  slikReviewedByUserId: 'slik_reviewed_by_user_id',
  slikReviewedAt: 'slik_reviewed_at',
  documentsSubmittedAt: 'documents_submitted_at',
  documentsSubmittedByUserId: 'documents_submitted_by_user_id',
  documentsSnapshot: 'documents_snapshot',
  bankApprovalStatus: 'bank_approval_status',
  bankName: 'bank_name',
  sp3kDate: 'sp3k_date',
  sp3kNote: 'sp3k_note',
  akadDate: 'akad_date',
  akadNote: 'akad_note',
  cancellationReason: 'cancellation_reason',
  cancelledByUserId: 'cancelled_by_user_id',
  cancelledByName: 'cancelled_by_name',
  cancelledAt: 'cancelled_at',
} as const satisfies Partial<Record<keyof Application, string>>;

export type ApplicationPatch = Partial<Pick<Application, keyof typeof APPLICATION_COLUMNS>>;

export async function updateApplication(tx: SqlExecutor, id: string, patch: ApplicationPatch, updatedAt: string): Promise<void> {
  const entries = Object.entries(patch).filter(([key, value]) => Object.hasOwn(APPLICATION_COLUMNS, key) && value !== undefined);
  const sets = entries.map(([key], index) => {
    const column = APPLICATION_COLUMNS[key as keyof typeof APPLICATION_COLUMNS];
    return `${column} = $${index + 3}${column === 'documents_snapshot' ? '::jsonb' : ''}`;
  });
  await tx.query(
    `UPDATE hck_applications SET ${[...sets, 'updated_at = $2'].join(', ')} WHERE id = $1`,
    [id, updatedAt, ...entries.map(([key, value]) => (key === 'documentsSnapshot' ? JSON.stringify(value ?? []) : value))]
  );
}

/**
 * Melepas unit yang dipesan pengajuan yang berakhir tanpa akad (ditolak / gagal SLIK / dibatalkan).
 * Atomik di SQL: unit hanya kembali TERSEDIA bila masih DIPESAN dan tidak dipegang pengajuan aktif lain.
 * @returns id unit yang dilepas (untuk disalin ke cache), atau null.
 */
export async function releaseApplicationUnit(tx: SqlExecutor, application: Pick<Application, 'id' | 'houseUnitId'>, now: string): Promise<string | null> {
  if (!application.houseUnitId) return null;
  const { rows } = await tx.query(
    `UPDATE hck_house_units SET status = 'TERSEDIA', updated_at = $3
     WHERE id = $1 AND status = 'DIPESAN'
       AND NOT EXISTS (
         SELECT 1 FROM hck_applications
         WHERE house_unit_id = $1 AND id <> $2 AND stage NOT IN ('PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'DIBATALKAN')
       )
     RETURNING id`,
    [application.houseUnitId, application.id, now]
  );
  return rows[0] ? String(rows[0].id) : null;
}

export async function lockDocumentById(tx: SqlExecutor, id: string): Promise<DocumentRecord | null> {
  const { rows } = await tx.query('SELECT * FROM hck_documents WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapDocumentRow(rows[0]) : null;
}
