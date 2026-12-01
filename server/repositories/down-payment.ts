import { makeId } from '../store.ts';
import { HttpError } from '../routes/http.ts';
import { findCustomerById } from './crm.ts';
import { hasActiveSaleForUnit, insertFinancialTransaction, insertSale, nextSaleNumber } from './finance.ts';
import { selectRows } from '../neon-store.ts';
import { DOWN_PAYMENT_CATEGORY, HANDOVER_SETTLEMENT_CATEGORY, computeSaleBalances, roundCurrency, summarizeDownPaymentStatus, type DownPaymentStatus } from '../../src/shared/domain.ts';
import type { Application, FinancialTransaction, Sale } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * DP (uang muka) dari form "Pengajuan KPR ke bank".
 *
 * - Harga rumah = harga tipe rumah pada pengajuan.
 * - Bila pengajuan belum punya penjualan aktif, penjualan dibuat otomatis (status PROSES_AKAD). Unit TIDAK diubah
 *   (tetap DIPESAN) dan komisi TIDAK dibuat — komisi tetap mengikuti alur akad.
 * - DP dicatat sebagai PEMASUKAN kategori "Uang Muka (DP)" yang terhubung ke penjualan, sehingga
 *   piutang = harga rumah − uang yang sudah diterima.
 * - DP dari Admin langsung TERVERIFIKASI; DP dari Marketing MENUNGGU verifikasi Admin (belum mengurangi piutang).
 */

export const DOWN_PAYMENT_PROOF_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
export const DOWN_PAYMENT_MAX_AMOUNT = 1_000_000_000_000;

export interface DownPaymentInput {
  amount: number;
  proof: { originalName: string; mimeType: string; base64Data: string };
}

/** Validasi bentuk data DP (tanpa database). Mengembalikan pesan galat atau null. */
export function parseDownPaymentInput(raw: unknown): { ok: true; value: DownPaymentInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'DP wajib diisi beserta bukti DP.' };
  const body = raw as Record<string, unknown>;
  const amount = typeof body.amount === 'number' ? body.amount : Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: 'Nominal DP wajib diisi dan harus lebih dari 0.' };
  if (amount > DOWN_PAYMENT_MAX_AMOUNT) return { ok: false, error: 'Nominal DP terlalu besar.' };
  const proof = body.proof as Record<string, unknown> | undefined;
  const originalName = typeof proof?.originalName === 'string' ? proof.originalName.trim().slice(0, 200) : '';
  const mimeType = typeof proof?.mimeType === 'string' ? proof.mimeType : '';
  const base64Data = typeof proof?.base64Data === 'string' ? proof.base64Data : '';
  if (!originalName || !mimeType || !base64Data) return { ok: false, error: 'Bukti DP wajib diunggah (PDF, JPG, atau PNG).' };
  if (!DOWN_PAYMENT_PROOF_MIME_TYPES.includes(mimeType)) return { ok: false, error: 'Bukti DP harus berupa PDF, JPG, atau PNG.' };
  return { ok: true, value: { amount: roundCurrency(amount), proof: { originalName, mimeType, base64Data } } };
}

export async function findActiveSaleForApplication(db: SqlExecutor, applicationId: string, lock = false): Promise<Sale | null> {
  const [sale] = await selectRows(db, 'hck_sales', {
    where: "application_id = $1 AND status <> 'DIBATALKAN'",
    params: [applicationId],
    orderBy: 'created_at ASC',
    limit: 1,
    forUpdate: lock,
  });
  return sale ?? null;
}

export async function hasDownPaymentForApplication(db: SqlExecutor, applicationId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM hck_financial_transactions t JOIN hck_sales s ON s.id = t.sale_id
     WHERE s.application_id = $1 AND s.status <> 'DIBATALKAN' AND t.category_id = $2 AND t.verification_status <> 'DITOLAK' LIMIT 1`,
    [applicationId, DOWN_PAYMENT_CATEGORY.id]
  );
  return rows.length > 0;
}

/** Status konfirmasi DP per pengajuan (penjualan yang tidak dibatalkan). Pengajuan tanpa DP → BELUM_ADA. */
export async function downPaymentStatusesForApplications(db: SqlExecutor, applicationIds: string[]): Promise<Map<string, DownPaymentStatus>> {
  const result = new Map<string, DownPaymentStatus>();
  if (applicationIds.length === 0) return result;
  const { rows } = await db.query<{ application_id: string; verification_status: string }>(
    `SELECT s.application_id, t.verification_status FROM hck_financial_transactions t JOIN hck_sales s ON s.id = t.sale_id
     WHERE s.application_id = ANY($1::text[]) AND s.status <> 'DIBATALKAN' AND t.category_id = $2`,
    [applicationIds, DOWN_PAYMENT_CATEGORY.id]
  );
  const grouped = new Map<string, string[]>();
  for (const row of rows) grouped.set(row.application_id, [...(grouped.get(row.application_id) ?? []), row.verification_status]);
  for (const id of applicationIds) result.set(id, summarizeDownPaymentStatus(grouped.get(id) ?? []));
  return result;
}

/** Tambahkan downPaymentStatus ke daftar pengajuan (untuk tampilan Admin/Marketing). */
export async function withDownPaymentStatus<T extends Application>(db: SqlExecutor, applications: T[]): Promise<T[]> {
  const statuses = await downPaymentStatusesForApplications(db, applications.map((application) => application.id));
  return applications.map((application) => ({ ...application, downPaymentStatus: statuses.get(application.id) ?? 'BELUM_ADA' }));
}

/** Harga rumah untuk DP: harga tipe rumah, atau harga deal penjualan yang sudah ada. */
export async function downPaymentHousePrice(db: SqlExecutor, application: Pick<Application, 'id' | 'houseTypeId'>): Promise<number> {
  const sale = await findActiveSaleForApplication(db, application.id);
  if (sale) return sale.dealPrice;
  const [houseType] = await selectRows(db, 'hck_house_types', { where: 'id = $1', params: [application.houseTypeId] });
  return houseType ? Number(houseType.price) || 0 : 0;
}

export async function recordDownPayment(
  tx: SqlExecutor,
  params: {
    application: Application;
    amount: number;
    proof: { storageKey: string; originalName: string; mimeType: string };
    verified: boolean;
    actorUserId: string;
    now: string;
  }
): Promise<{ sale: Sale; transaction: FinancialTransaction; saleCreated: boolean }> {
  const { application, amount, proof, verified, actorUserId, now } = params;
  const today = now.slice(0, 10);
  const { sale, created: saleCreated } = await ensureSaleForApplication(tx, application, { verified, now, purpose: 'DP' });

  // DP tidak boleh melebihi sisa harga (pemasukan yang menunggu verifikasi ikut diperhitungkan).
  const linked = await selectRows(tx, 'hck_financial_transactions', { where: 'sale_id = $1', params: [sale.id] });
  const [balance] = computeSaleBalances(linked, [sale]);
  const remaining = roundCurrency(Math.max(0, (balance?.receivable ?? sale.dealPrice) - (balance?.pendingIncome ?? 0)));
  if (amount > remaining) {
    throw new HttpError(400, `DP melebihi sisa harga rumah (maksimal Rp ${remaining.toLocaleString('id-ID')}).`);
  }

  await tx.query(
    'INSERT INTO hck_financial_categories (id, name, type, description) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
    [DOWN_PAYMENT_CATEGORY.id, DOWN_PAYMENT_CATEGORY.name, DOWN_PAYMENT_CATEGORY.type, DOWN_PAYMENT_CATEGORY.description]
  );
  const transaction: FinancialTransaction = {
    id: makeId('tx'),
    categoryId: DOWN_PAYMENT_CATEGORY.id,
    categoryName: DOWN_PAYMENT_CATEGORY.name,
    type: 'PEMASUKAN',
    amount,
    transactionDate: today,
    description: `DP ${application.applicationNumber} · ${application.applicantName} (${sale.saleNumber})`,
    saleId: sale.id,
    attachmentRef: '',
    proofStorageKey: proof.storageKey,
    proofOriginalName: proof.originalName,
    proofMimeType: proof.mimeType,
    verificationStatus: verified ? 'TERVERIFIKASI' : 'MENUNGGU',
    createdByUserId: actorUserId,
    createdAt: now,
    updatedAt: now,
  };
  await insertFinancialTransaction(tx, transaction);
  return { sale, transaction, saleCreated };
}

/**
 * Penjualan aktif milik pengajuan; dibuat otomatis (harga = harga tipe rumah, status PROSES_AKAD) bila belum ada.
 * Unit tidak diubah dan komisi tidak dibuat di sini.
 */
export async function ensureSaleForApplication(
  tx: SqlExecutor,
  application: Application,
  options: { verified: boolean; now: string; purpose: string }
): Promise<{ sale: Sale; created: boolean }> {
  const existing = await findActiveSaleForApplication(tx, application.id, true);
  if (existing) return { sale: existing, created: false };
  const { verified, now, purpose } = options;
  const today = now.slice(0, 10);
  if (!application.houseUnitId) throw new HttpError(409, `Unit rumah pada pengajuan belum dipilih; ${purpose} belum dapat dicatat.`);
  const [houseType] = await selectRows(tx, 'hck_house_types', { where: 'id = $1', params: [application.houseTypeId] });
  const price = houseType ? roundCurrency(Number(houseType.price) || 0) : 0;
  if (price <= 0) throw new HttpError(409, `Harga tipe rumah belum diisi; lengkapi harga di menu Produk sebelum mencatat ${purpose}.`);
  if (await hasActiveSaleForUnit(tx, application.houseUnitId)) {
    throw new HttpError(409, 'Unit ini sudah tercatat pada penjualan lain.');
  }
  const customer = await findCustomerById(tx, application.customerId);
  const employeeId = application.employeeId || customer?.employeeId || '';
  if (!employeeId) throw new HttpError(409, 'Marketing PJ untuk pengajuan ini belum ditetapkan.');
  const sale: Sale = {
    id: makeId('sale'),
    saleNumber: await nextSaleNumber(tx, today.slice(0, 4)),
    applicationId: application.id,
    customerId: application.customerId,
    employeeId,
    projectId: application.projectId,
    houseTypeId: application.houseTypeId,
    houseUnitId: application.houseUnitId,
    dealPrice: price,
    bookingFeePaid: 0,
    paymentMethod: 'KPR',
    status: 'PROSES_AKAD',
    verifiedByAdmin: verified,
    saleDate: today,
    createdAt: now,
    updatedAt: now,
  };
  await insertSale(tx, sale);
  return { sale, created: true };
}

/**
 * Serah terima rumah = pembayaran dianggap lunas.
 * Sisa piutang (harga rumah − semua uang yang sudah diterima) dicatat sebagai PEMASUKAN "Pelunasan Serah Terima",
 * penjualan → SELESAI, unit → TERJUAL. Pemasukan yang masih MENUNGGU verifikasi harus diputus dulu
 * agar sisa piutang tidak terhitung ganda.
 */
export async function settleSaleOnHandover(
  tx: SqlExecutor,
  params: { application: Application; actorUserId: string; now: string; today: string }
): Promise<{ sale: Sale; amount: number; transactionId?: string; saleCreated: boolean }> {
  const { application, actorUserId, now, today } = params;
  const { sale, created } = await ensureSaleForApplication(tx, application, { verified: true, now, purpose: 'pelunasan serah terima' });
  const linked = await selectRows(tx, 'hck_financial_transactions', { where: 'sale_id = $1', params: [sale.id] });
  const [balance] = computeSaleBalances(linked, [sale]);
  if (balance && balance.pendingIncome > 0) {
    throw new HttpError(409, `Masih ada pembayaran ${sale.saleNumber} sebesar Rp ${balance.pendingIncome.toLocaleString('id-ID')} yang menunggu verifikasi. Verifikasi atau tolak di menu Keuangan sebelum serah terima.`);
  }
  const amount = roundCurrency(balance?.receivable ?? 0);
  let transactionId: string | undefined;
  if (amount > 0) {
    await tx.query(
      'INSERT INTO hck_financial_categories (id, name, type, description) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
      [HANDOVER_SETTLEMENT_CATEGORY.id, HANDOVER_SETTLEMENT_CATEGORY.name, HANDOVER_SETTLEMENT_CATEGORY.type, HANDOVER_SETTLEMENT_CATEGORY.description]
    );
    const transaction: FinancialTransaction = {
      id: makeId('tx'),
      categoryId: HANDOVER_SETTLEMENT_CATEGORY.id,
      categoryName: HANDOVER_SETTLEMENT_CATEGORY.name,
      type: 'PEMASUKAN',
      amount,
      transactionDate: today,
      description: `Pelunasan serah terima ${application.applicationNumber} · ${application.applicantName} (${sale.saleNumber})`,
      saleId: sale.id,
      attachmentRef: '',
      verificationStatus: 'TERVERIFIKASI',
      createdByUserId: actorUserId,
      createdAt: now,
      updatedAt: now,
    };
    await insertFinancialTransaction(tx, transaction);
    transactionId = transaction.id;
  }
  await tx.query("UPDATE hck_sales SET status = 'SELESAI', updated_at = $2 WHERE id = $1", [sale.id, now]);
  await tx.query("UPDATE hck_house_units SET status = 'TERJUAL', updated_at = $2 WHERE id = $1", [sale.houseUnitId, now]);
  return { sale: { ...sale, status: 'SELESAI' }, amount, transactionId, saleCreated: created };
}

/**
 * Koreksi tahap mundur dari Serah Terima: pemasukan pelunasan otomatis dibatalkan (DITOLAK, tetap terlihat di
 * riwayat), penjualan kembali PROSES_AKAD dan unit kembali DIPESAN. @returns nominal pelunasan yang dibatalkan.
 */
export async function revertHandoverSettlement(tx: SqlExecutor, applicationId: string, now: string): Promise<number> {
  const [sale] = await selectRows(tx, 'hck_sales', { where: "application_id = $1 AND status = 'SELESAI'", params: [applicationId], forUpdate: true });
  if (!sale) return 0;
  const { rows } = await tx.query<{ amount: string }>(
    `UPDATE hck_financial_transactions SET verification_status = 'DITOLAK',
       description = description || ' — dibatalkan (koreksi tahap serah terima)', updated_at = $3
     WHERE sale_id = $1 AND category_id = $2 AND verification_status <> 'DITOLAK' RETURNING amount::text AS amount`,
    [sale.id, HANDOVER_SETTLEMENT_CATEGORY.id, now]
  );
  await tx.query("UPDATE hck_sales SET status = 'PROSES_AKAD', updated_at = $2 WHERE id = $1", [sale.id, now]);
  await tx.query("UPDATE hck_house_units SET status = 'DIPESAN', updated_at = $2 WHERE id = $1 AND status = 'TERJUAL'", [sale.houseUnitId, now]);
  return roundCurrency(rows.reduce((sum, row) => sum + Number(row.amount), 0));
}

/**
 * Pengajuan dibatalkan → penjualan dari DP ikut dibatalkan sehingga sisa piutangnya hilang.
 * DP tidak dikembalikan: transaksi DP tetap tercatat sebagai pemasukan, saldo kas tidak berkurang.
 */
export async function cancelSalesForApplication(tx: SqlExecutor, applicationId: string, now: string): Promise<string[]> {
  const { rows } = await tx.query(
    "UPDATE hck_sales SET status = 'DIBATALKAN', updated_at = $2 WHERE application_id = $1 AND status = 'PROSES_AKAD' RETURNING id",
    [applicationId, now]
  );
  return rows.map((row) => String((row as { id: string }).id));
}
