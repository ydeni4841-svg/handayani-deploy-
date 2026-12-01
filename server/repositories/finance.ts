import type { SqlExecutor } from '../db/sql.ts';
import { mapCommissionRow, mapHouseUnitRow } from '../neon-store.ts';
import type { Commission, CommissionPayment, FinancialCategory, FinancialTransaction, HouseUnit, Sale } from '../../src/shared/types.ts';

/**
 * Repository penjualan, komisi, dan keuangan (Tahap 4 migrasi SQL).
 */

export async function lockHouseUnitById(tx: SqlExecutor, id: string): Promise<HouseUnit | null> {
  const { rows } = await tx.query('SELECT * FROM hck_house_units WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapHouseUnitRow(rows[0]) : null;
}

export async function hasActiveSaleForUnit(db: SqlExecutor, unitId: string): Promise<boolean> {
  const { rows } = await db.query("SELECT 1 FROM hck_sales WHERE house_unit_id = $1 AND status <> 'DIBATALKAN' LIMIT 1", [unitId]);
  return rows.length > 0;
}

/** Nomor penjualan berikutnya untuk tahun tertentu (format SL-YYYY-0001). Keunikan akhir dijamin UNIQUE di database. */
export async function nextSaleNumber(tx: SqlExecutor, year: string): Promise<string> {
  const prefix = `SL-${year}-`;
  const { rows } = await tx.query<{ max_seq: string | null; total: string }>(
    `SELECT MAX(CASE WHEN sale_number ~ $1::text THEN substring(sale_number from $2::int)::int END)::text AS max_seq,
            COUNT(*)::text AS total
     FROM hck_sales`,
    [`^${prefix}[0-9]+$`, prefix.length + 1]
  );
  const next = Math.max(Number(rows[0]?.max_seq || 0), Number(rows[0]?.total || 0)) + 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

export async function insertSale(tx: SqlExecutor, s: Sale): Promise<void> {
  await tx.query(
    `INSERT INTO hck_sales (id, sale_number, application_id, customer_id, employee_id, project_id, house_type_id, house_unit_id, deal_price, booking_fee_paid, payment_method, status, verified_by_admin, sale_date, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      s.id, s.saleNumber, s.applicationId ?? null, s.customerId, s.employeeId, s.projectId, s.houseTypeId, s.houseUnitId,
      s.dealPrice, s.bookingFeePaid, s.paymentMethod, s.status, s.verifiedByAdmin, s.saleDate, s.createdAt, s.updatedAt,
    ]
  );
}

export async function insertCommission(tx: SqlExecutor, c: Commission): Promise<void> {
  await tx.query(
    `INSERT INTO hck_commissions (id, sale_id, application_id, employee_id, rule_type, rule_value, amount, status, notes, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [c.id, c.saleId, c.applicationId ?? null, c.employeeId, c.ruleType, c.ruleValue, c.amount, c.status, c.notes, c.createdAt, c.updatedAt]
  );
}

export async function lockCommissionById(tx: SqlExecutor, id: string): Promise<Commission | null> {
  const { rows } = await tx.query('SELECT * FROM hck_commissions WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapCommissionRow(rows[0]) : null;
}

/** Komisi aktif (bukan dibatalkan) milik sebuah pengajuan — langsung atau lewat penjualan yang tertaut. */
export async function findActiveCommissionForApplication(tx: SqlExecutor, applicationId: string, lock = false): Promise<Commission | null> {
  const { rows } = await tx.query(
    `SELECT * FROM hck_commissions
     WHERE status <> 'DIBATALKAN'
       AND (application_id = $1 OR sale_id IN (SELECT id FROM hck_sales WHERE application_id = $1))
     ORDER BY created_at DESC
     LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [applicationId]
  );
  return rows[0] ? mapCommissionRow(rows[0]) : null;
}

export async function firstSaleIdForApplication(db: SqlExecutor, applicationId: string): Promise<string | null> {
  const { rows } = await db.query('SELECT id FROM hck_sales WHERE application_id = $1 ORDER BY created_at ASC LIMIT 1', [applicationId]);
  return rows[0] ? String(rows[0].id) : null;
}

export async function insertCommissionPayment(tx: SqlExecutor, p: CommissionPayment): Promise<void> {
  await tx.query(
    `INSERT INTO hck_commission_payments (id, commission_id, employee_id, amount_paid, payment_date, reference_number, verified_by_user_id, proof_storage_key, proof_original_name, proof_mime_type, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      p.id, p.commissionId, p.employeeId, p.amountPaid, p.paymentDate, p.referenceNumber, p.verifiedByUserId,
      p.proofStorageKey ?? null, p.proofOriginalName ?? null, p.proofMimeType ?? null, p.createdAt,
    ]
  );
}

export async function insertFinancialTransaction(tx: SqlExecutor, t: FinancialTransaction): Promise<void> {
  await tx.query(
    `INSERT INTO hck_financial_transactions (id, category_id, category_name, type, amount, transaction_date, description, sale_id, attachment_ref, verification_status, created_by_user_id, created_at, updated_at, proof_storage_key, proof_original_name, proof_mime_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      t.id, t.categoryId, t.categoryName, t.type, t.amount, t.transactionDate, t.description, t.saleId ?? null,
      t.attachmentRef ?? null, t.verificationStatus, t.createdByUserId, t.createdAt, t.updatedAt,
      t.proofStorageKey ?? null, t.proofOriginalName ?? null, t.proofMimeType ?? null,
    ]
  );
}

export async function findFinancialCategory(db: SqlExecutor, id: string): Promise<FinancialCategory | null> {
  const { rows } = await db.query('SELECT id, name, type, description FROM hck_financial_categories WHERE id = $1', [id]);
  return rows[0] ? { id: String(rows[0].id), name: String(rows[0].name), type: rows[0].type as FinancialCategory['type'], description: String(rows[0].description) } : null;
}
