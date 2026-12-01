import type { RequestHandler, Router } from 'express';
import { dbStore, makeId } from '../store.ts';
import { requireAuth } from '../security.ts';
import { storageAdapter } from '../storage.ts';
import { HttpError, auditFor, handle } from './http.ts';
import { runSqlWrite } from './sql-runner.ts';
import { findEmployeeById, insertAudit, isUniqueViolation } from '../repositories/accounts.ts';
import { findCustomerById } from '../repositories/crm.ts';
import { findApplicationById, lockApplicationById } from '../repositories/applications.ts';
import {
  findActiveCommissionForApplication,
  findFinancialCategory,
  firstSaleIdForApplication,
  hasActiveSaleForUnit,
  insertCommission,
  insertCommissionPayment,
  insertFinancialTransaction,
  insertSale,
  lockCommissionById,
  lockHouseUnitById,
  nextSaleNumber,
} from '../repositories/finance.ts';
import { BOOKING_FEE_CATEGORY_ID, calculateCommissionAmount, computeSaleBalances, roundCurrency } from '../../src/shared/domain.ts';
import { correctSaleSchema, createFinancialTransactionSchema, createSaleSchema } from '../../src/shared/validation.ts';
import type { Commission, CommissionPayment, CommissionStatus, FinancialTransaction, Sale } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';
import { selectRows } from '../neon-store.ts';

/**
 * Tahap 4 migrasi SQL — penjualan, komisi, dan transaksi keuangan.
 * Kontrak API tidak berubah. Pencegahan pembayaran ganda kini memakai kunci baris PostgreSQL
 * (aman untuk banyak instance), menggantikan kunci in-process.
 */

export interface FinanceRouteDeps {
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
}

const COMMISSION_STATUSES: CommissionStatus[] = ['MENUNGGU_VERIFIKASI', 'DISETUJUI', 'DIBAYARKAN', 'DIBATALKAN'];
// Komisi yang sudah dibayar/dibatalkan bersifat final agar tidak tercipta pembayaran & pengeluaran ganda.
const COMMISSION_TRANSITIONS: Record<CommissionStatus, CommissionStatus[]> = {
  MENUNGGU_VERIFIKASI: ['DISETUJUI', 'DIBATALKAN'],
  DISETUJUI: ['DIBAYARKAN', 'DIBATALKAN', 'MENUNGGU_VERIFIKASI'],
  DIBAYARKAN: [],
  DIBATALKAN: [],
};
const PROOF_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function registerFinanceRoutes(router: Router, deps: FinanceRouteDeps): void {
  const runFinance = runSqlWrite;
  /**
   * Jalur cepat untuk klik ganda pada instance yang sama: ditolak SEBELUM bukti diunggah agar tidak
   * ada berkas yatim. Penjamin kebenaran tetap kunci baris SQL di bawah (berlaku lintas instance).
   */
  const akadPaymentsInFlight = new Set<string>();

  // ---------------------------------------------------------------- Penjualan (+ komisi & booking fee)
  router.post('/admin/sales', requireAuth, ...deps.requireAdminPermission('manage_sales'), handle(async (req, res) => {
    const parsed = createSaleSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data penjualan tidak valid.');
    const data = parsed.data;
    if (data.commissionRuleType === 'PERSENTASE' && data.commissionRuleValue > 100) throw new HttpError(400, 'Persentase komisi maksimal 100%.');
    if (data.bookingFeePaid > data.dealPrice) throw new HttpError(400, 'Booking fee tidak boleh melebihi harga transaksi.');

    const attempt = () => runFinance(async (tx) => {
      const unit = await lockHouseUnitById(tx, data.houseUnitId);
      if (!unit) throw new HttpError(404, 'Unit tidak ditemukan.');
      if (unit.houseTypeId !== data.houseTypeId || unit.projectId !== data.projectId) {
        throw new HttpError(400, 'Unit tidak sesuai dengan proyek/tipe rumah yang dipilih.');
      }
      if (unit.status === 'TERJUAL' || await hasActiveSaleForUnit(tx, unit.id)) throw new HttpError(409, 'Unit ini sudah terjual.');
      if (!await findCustomerById(tx, data.customerId)) throw new HttpError(400, 'Konsumen tidak ditemukan.');
      if (!await findEmployeeById(tx, data.employeeId)) throw new HttpError(400, 'Marketing tidak ditemukan.');
      if (data.applicationId) {
        const linked = await findApplicationById(tx, data.applicationId);
        if (!linked || linked.customerId !== data.customerId) throw new HttpError(400, 'Pengajuan tidak ditemukan untuk konsumen ini.');
        if (linked.houseUnitId && linked.houseUnitId !== unit.id) throw new HttpError(400, 'Unit berbeda dengan unit pada pengajuan konsumen.');
      } else if (unit.status === 'DIPESAN') {
        throw new HttpError(409, 'Unit sedang dipesan pengajuan lain; tautkan penjualan ke pengajuan tersebut.');
      }

      const now = new Date().toISOString();
      const saleYear = /^\d{4}/.test(data.saleDate) ? data.saleDate.slice(0, 4) : now.slice(0, 4);
      const sale: Sale = {
        id: makeId('sale'),
        saleNumber: await nextSaleNumber(tx, saleYear),
        applicationId: data.applicationId,
        customerId: data.customerId,
        employeeId: data.employeeId,
        projectId: data.projectId,
        houseTypeId: data.houseTypeId,
        houseUnitId: data.houseUnitId,
        dealPrice: roundCurrency(data.dealPrice),
        bookingFeePaid: roundCurrency(data.bookingFeePaid),
        paymentMethod: data.paymentMethod,
        status: 'PROSES_AKAD',
        verifiedByAdmin: true,
        saleDate: data.saleDate,
        createdAt: now,
        updatedAt: now,
      };
      await insertSale(tx, sale);
      await tx.query("UPDATE hck_house_units SET status = 'TERJUAL', updated_at = $2 WHERE id = $1", [unit.id, now]);

      const commissionAmount = calculateCommissionAmount(sale.dealPrice, data.commissionRuleType, data.commissionRuleValue);
      const commission: Commission = {
        id: makeId('comm'),
        saleId: sale.id,
        employeeId: sale.employeeId,
        ruleType: data.commissionRuleType,
        ruleValue: data.commissionRuleValue,
        amount: commissionAmount,
        status: 'MENUNGGU_VERIFIKASI',
        notes: `Komisi dari transaksi ${sale.saleNumber}`,
        createdAt: now,
        updatedAt: now,
      };
      await insertCommission(tx, commission);

      const transactionIds: string[] = [];
      if (sale.bookingFeePaid > 0) {
        const bookingFee: FinancialTransaction = {
          id: makeId('tx'),
          categoryId: BOOKING_FEE_CATEGORY_ID,
          categoryName: 'Uang Tanda Jadi (Booking Fee)',
          type: 'PEMASUKAN',
          amount: sale.bookingFeePaid,
          transactionDate: sale.saleDate,
          description: `Tanda jadi unit ${unit.blockCode} (${sale.saleNumber})`,
          saleId: sale.id,
          verificationStatus: 'TERVERIFIKASI',
          createdByUserId: req.session!.userId,
          createdAt: now,
          updatedAt: now,
        };
        await insertFinancialTransaction(tx, bookingFee);
        transactionIds.push(bookingFee.id);
      }
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'CREATE_SALE',
        entity: 'Sale',
        entityId: sale.id,
        afterData: { saleNumber: sale.saleNumber, dealPrice: sale.dealPrice, commissionAmount },
      }));
      return { sale, commission, transactionIds, audit };
    });

    // Nomor penjualan bentrok (dua penjualan bersamaan) → ulangi dengan nomor berikutnya.
    for (let tries = 0; ; tries += 1) {
      try {
        const result = await attempt();
        return res.status(201).json({ sale: result.sale, commission: result.commission });
      } catch (error) {
        if (tries < 2 && isUniqueViolation(error)) continue;
        throw error;
      }
    }
  }));

  // ---------------------------------------------------------------- Koreksi nominal penjualan (salah input)
  /**
   * Mengubah harga deal & booking fee dalam satu transaksi SQL, sekaligus menyelaraskan:
   * - transaksi kas booking fee otomatis (diubah / dibuat / dihapus mengikuti booking fee baru);
   * - komisi PERSENTASE yang belum dibayar (dihitung ulang dari harga deal baru).
   * Komisi yang sudah DIBAYARKAN tidak diubah (final) dan dilaporkan di respons agar admin menindaklanjuti.
   */
  router.put('/admin/sales/:id/correction', requireAuth, ...deps.requireAdminPermission('manage_sales'), handle(async (req, res) => {
    const parsed = correctSaleSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data koreksi tidak valid.');
    const data = parsed.data;

    const result = await runFinance(async (tx) => {
      const [sale] = await selectRows(tx, 'hck_sales', { where: 'id = $1', params: [req.params.id], forUpdate: true });
      if (!sale) throw new HttpError(404, 'Penjualan tidak ditemukan.');
      if (sale.status === 'DIBATALKAN') throw new HttpError(409, 'Penjualan yang dibatalkan tidak dapat dikoreksi.');

      const dealPrice = roundCurrency(data.dealPrice);
      const bookingFeePaid = roundCurrency(data.bookingFeePaid);
      if (dealPrice === sale.dealPrice && bookingFeePaid === sale.bookingFeePaid) {
        throw new HttpError(400, 'Tidak ada perubahan nominal.');
      }
      const now = new Date().toISOString();

      // Transaksi booking fee otomatis harus tunggal agar dapat diselaraskan dengan aman.
      const bookingTxs = await selectRows(tx, 'hck_financial_transactions', {
        where: "sale_id = $1 AND category_id = $2 AND type = 'PEMASUKAN'",
        params: [sale.id, BOOKING_FEE_CATEGORY_ID],
        forUpdate: true,
      });
      if (bookingTxs.length > 1) {
        throw new HttpError(409, 'Penjualan ini memiliki lebih dari satu transaksi booking fee. Rapikan Buku Kas terlebih dahulu.');
      }
      const bookingTx = bookingTxs[0];
      if (bookingTx && bookingFeePaid > 0) {
        await tx.query('UPDATE hck_financial_transactions SET amount = $2, updated_at = $3 WHERE id = $1', [bookingTx.id, bookingFeePaid, now]);
      } else if (bookingTx) {
        await tx.query('DELETE FROM hck_financial_transactions WHERE id = $1', [bookingTx.id]);
      } else if (bookingFeePaid > 0 && sale.bookingFeePaid !== bookingFeePaid) {
        const [unit] = await selectRows(tx, 'hck_house_units', { where: 'id = $1', params: [sale.houseUnitId] });
        await insertFinancialTransaction(tx, {
          id: makeId('tx'),
          categoryId: BOOKING_FEE_CATEGORY_ID,
          categoryName: 'Uang Tanda Jadi (Booking Fee)',
          type: 'PEMASUKAN',
          amount: bookingFeePaid,
          transactionDate: sale.saleDate,
          description: `Tanda jadi unit ${unit?.blockCode || sale.houseUnitId} (${sale.saleNumber})`,
          saleId: sale.id,
          verificationStatus: 'TERVERIFIKASI',
          createdByUserId: req.session!.userId,
          createdAt: now,
          updatedAt: now,
        });
      }

      await tx.query('UPDATE hck_sales SET deal_price = $2, booking_fee_paid = $3, updated_at = $4 WHERE id = $1', [sale.id, dealPrice, bookingFeePaid, now]);

      const commissions = await selectRows(tx, 'hck_commissions', { where: "sale_id = $1 AND status <> 'DIBATALKAN'", params: [sale.id], forUpdate: true });
      const recalculated: Array<{ id: string; before: number; after: number }> = [];
      const lockedCommissionIds: string[] = [];
      for (const commission of commissions) {
        if (commission.ruleType !== 'PERSENTASE') continue;
        if (commission.status === 'DIBAYARKAN') {
          lockedCommissionIds.push(commission.id);
          continue;
        }
        const amount = calculateCommissionAmount(dealPrice, 'PERSENTASE', commission.ruleValue);
        if (amount === commission.amount) continue;
        await tx.query('UPDATE hck_commissions SET amount = $2, updated_at = $3 WHERE id = $1', [commission.id, amount, now]);
        recalculated.push({ id: commission.id, before: commission.amount, after: amount });
      }

      await insertAudit(tx, auditFor(req, {
        action: 'CORRECT_SALE',
        entity: 'Sale',
        entityId: sale.id,
        beforeData: { saleNumber: sale.saleNumber, dealPrice: sale.dealPrice, bookingFeePaid: sale.bookingFeePaid },
        afterData: { dealPrice, bookingFeePaid, reason: data.reason, recalculatedCommissions: recalculated, lockedCommissionIds },
      }));

      const [updated] = await selectRows(tx, 'hck_sales', { where: 'id = $1', params: [sale.id] });
      return { sale: updated, recalculatedCommissions: recalculated.length, lockedCommissions: lockedCommissionIds.length };
    });
    res.json(result);
  }));

  // ---------------------------------------------------------------- Pembayaran komisi akad (wajib bukti)
  router.post('/admin/commissions/akad/:applicationId/pay', requireAuth, ...deps.requireAdminPermission('manage_commissions'), handle(async (req, res) => {
    const { paymentDate, amount, originalName, mimeType, base64Data } = (req.body || {}) as {
      paymentDate?: string;
      amount?: number | string;
      originalName?: string;
      mimeType?: string;
      base64Data?: string;
    };

    /** Validasi lengkap; dijalankan dua kali: sebelum unggah (tanpa kunci) dan di dalam transaksi (dengan kunci). */
    const validate = async (db: SqlExecutor, lock: boolean) => {
      const application = lock ? await lockApplicationById(db, req.params.applicationId) : await findApplicationById(db, req.params.applicationId);
      if (!application) throw new HttpError(404, 'Pengajuan tidak ditemukan.');
      if (!['AKAD', 'SERAH_TERIMA'].includes(application.stage)) {
        throw new HttpError(409, 'Komisi hanya dapat dibayarkan untuk konsumen yang sudah mencapai tahap Akad.');
      }
      const customer = await findCustomerById(db, application.customerId, { includeDeleted: true });
      const employee = await findEmployeeById(db, application.employeeId || customer?.employeeId || '');
      if (!employee) throw new HttpError(409, 'Marketing PJ untuk konsumen ini belum ditetapkan.');
      if (!isValidDateOnly(paymentDate)) throw new HttpError(400, 'Tanggal pembayaran wajib diisi dengan format yang valid.');
      const amountValue = roundCurrency(Number(amount));
      if (!Number.isFinite(amountValue) || amountValue <= 0) throw new HttpError(400, 'Nominal komisi harus lebih dari 0.');
      if (!originalName || !mimeType || !base64Data) throw new HttpError(400, 'Bukti pembayaran wajib diunggah (PDF, JPG, atau PNG).');
      if (!PROOF_MIME_TYPES.includes(mimeType)) throw new HttpError(400, 'Bukti pembayaran harus berupa PDF, JPG, atau PNG.');
      const commission = await findActiveCommissionForApplication(db, application.id, lock);
      if (commission?.status === 'DIBAYARKAN') throw new HttpError(409, 'Komisi untuk konsumen ini sudah dibayarkan.');
      return { application, employee, amountValue, commission };
    };

    await dbStore.withSql(({ db }) => validate(db, false));
    const applicationId = req.params.applicationId;
    if (akadPaymentsInFlight.has(applicationId)) throw new HttpError(409, 'Pembayaran komisi untuk konsumen ini sedang diproses.');
    akadPaymentsInFlight.add(applicationId);
    try {
      return await payAkadCommission();
    } finally {
      akadPaymentsInFlight.delete(applicationId);
    }

    async function payAkadCommission() {
      let stored: Awaited<ReturnType<typeof storageAdapter.savePrivateFile>>;
      try {
        stored = await storageAdapter.savePrivateFile({
          folder: 'commission-proofs',
          originalName: String(originalName).slice(0, 200),
          mimeType: mimeType as string,
          base64Data: base64Data as string,
          maxBytes: 5 * 1024 * 1024,
        });
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : 'Gagal menyimpan bukti pembayaran.');
      }

      const result = await runFinance(async (tx) => {
        // Kunci baris pengajuan: permintaan kedua menunggu, lalu melihat status DIBAYARKAN → 409.
        const { application, employee, amountValue, commission: existing } = await validate(tx, true);
        const now = new Date().toISOString();
        let commission: Commission;
        if (existing) {
          await tx.query(
            "UPDATE hck_commissions SET application_id = $2, amount = $3, status = 'DIBAYARKAN', updated_at = $4 WHERE id = $1",
            [existing.id, application.id, amountValue, now]
          );
          commission = { ...existing, applicationId: application.id, amount: amountValue, status: 'DIBAYARKAN', updatedAt: now };
        } else {
          commission = {
            id: makeId('comm'),
            saleId: (await firstSaleIdForApplication(tx, application.id)) || '',
            applicationId: application.id,
            employeeId: employee.id,
            ruleType: 'NOMINAL',
            ruleValue: amountValue,
            amount: amountValue,
            status: 'DIBAYARKAN',
            notes: `Komisi akad ${application.applicationNumber} · ${application.applicantName}`,
            createdAt: now,
            updatedAt: now,
          };
          await insertCommission(tx, commission);
        }
        const payment: CommissionPayment = {
          id: makeId('cpay'),
          commissionId: commission.id,
          employeeId: commission.employeeId,
          amountPaid: amountValue,
          paymentDate: paymentDate as string,
          referenceNumber: `PAY-${Date.now()}`,
          verifiedByUserId: req.session!.userId,
          proofStorageKey: stored.storageKey,
          proofOriginalName: String(originalName).slice(0, 200),
          proofMimeType: stored.mimeType,
          createdAt: now,
        };
        await insertCommissionPayment(tx, payment);
        const expense: FinancialTransaction = {
          id: makeId('tx'),
          categoryId: 'fcat-out-4',
          categoryName: 'Pembayaran Komisi Marketing',
          type: 'PENGELUARAN',
          amount: amountValue,
          transactionDate: paymentDate as string,
          description: `Pencairan komisi ${employee.name} untuk akad ${application.applicationNumber} (Ref: ${payment.referenceNumber})`,
          saleId: commission.saleId || undefined,
          verificationStatus: 'TERVERIFIKASI',
          createdByUserId: req.session!.userId,
          createdAt: now,
          updatedAt: now,
        };
        await insertFinancialTransaction(tx, expense);
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'PAY_COMMISSION_WITH_PROOF',
          entity: 'Commission',
          entityId: commission.id,
          beforeData: existing ? { status: existing.status, amount: existing.amount } : null,
          afterData: { status: 'DIBAYARKAN', amount: amountValue, paymentDate, applicationId: application.id },
        }));
        return { commissionId: commission.id, payment, audit };
      });
      res.json({ commission: (await dbStore.withSql(({ db }) => selectRows(db, 'hck_commissions', { where: 'id = $1', params: [result.commissionId] })))[0], payment: result.payment });
    }
  }));

  // ---------------------------------------------------------------- Ubah status komisi
  router.put('/admin/commissions/:id/status', requireAuth, ...deps.requireAdminPermission('manage_commissions'), handle(async (req, res) => {
    const { status, referenceNumber } = (req.body || {}) as { status?: CommissionStatus; referenceNumber?: string };
    if (!status || !COMMISSION_STATUSES.includes(status)) throw new HttpError(400, 'Status komisi tidak valid.');
    if (referenceNumber !== undefined && (typeof referenceNumber !== 'string' || referenceNumber.length > 80)) {
      throw new HttpError(400, 'Nomor referensi pembayaran maksimal 80 karakter.');
    }
    const result = await runFinance(async (tx) => {
      const commission = await lockCommissionById(tx, req.params.id);
      if (!commission) throw new HttpError(404, 'Data komisi tidak ditemukan.');
      if (commission.status === status) throw new HttpError(409, 'Status komisi sudah sesuai.');
      if (!(COMMISSION_TRANSITIONS[commission.status] || []).includes(status)) {
        throw new HttpError(409, `Status komisi tidak dapat diubah dari ${commission.status} ke ${status}.`);
      }
      const now = new Date().toISOString();
      await tx.query('UPDATE hck_commissions SET status = $2, updated_at = $3 WHERE id = $1', [commission.id, status, now]);
      const paymentIds: string[] = [];
      const transactionIds: string[] = [];
      if (status === 'DIBAYARKAN') {
        const payment: CommissionPayment = {
          id: makeId('cpay'),
          commissionId: commission.id,
          employeeId: commission.employeeId,
          amountPaid: commission.amount,
          paymentDate: now.slice(0, 10),
          referenceNumber: referenceNumber || `PAY-${Date.now()}`,
          verifiedByUserId: req.session!.userId,
          createdAt: now,
        };
        await insertCommissionPayment(tx, payment);
        const expense: FinancialTransaction = {
          id: makeId('tx'),
          categoryId: 'fcat-out-4',
          categoryName: 'Pembayaran Komisi Marketing',
          type: 'PENGELUARAN',
          amount: commission.amount,
          transactionDate: now.slice(0, 10),
          description: `Pencairan komisi ${commission.notes} (Ref: ${payment.referenceNumber})`,
          saleId: commission.saleId,
          verificationStatus: 'TERVERIFIKASI',
          createdByUserId: req.session!.userId,
          createdAt: now,
          updatedAt: now,
        };
        await insertFinancialTransaction(tx, expense);
        paymentIds.push(payment.id);
        transactionIds.push(expense.id);
      }
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'UPDATE_COMMISSION_STATUS',
        entity: 'Commission',
        entityId: commission.id,
        beforeData: { status: commission.status },
        afterData: { status },
      }));
      return { id: commission.id, paymentIds, transactionIds, audit };
    });
    res.json({ commission: (await dbStore.withSql(({ db }) => selectRows(db, 'hck_commissions', { where: 'id = $1', params: [result.id] })))[0] });
  }));

  // ---------------------------------------------------------------- Transaksi keuangan manual
  router.post('/admin/finance/transactions', requireAuth, ...deps.requireAdminPermission('manage_finance'), handle(async (req, res) => {
    const parsed = createFinancialTransactionSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data transaksi tidak valid.');
    const result = await runFinance(async (tx) => {
      const category = await findFinancialCategory(tx, parsed.data.categoryId);
      if (!category) throw new HttpError(400, 'Kategori keuangan tidak ditemukan.');
      if (parsed.data.saleId) {
        // Pemasukan yang terhubung ke penjualan mengurangi piutangnya: penjualan harus ada dan masih aktif.
        // Baris penjualan dikunci agar dua pembayaran bersamaan tidak sama-sama lolos cek "belum lunas".
        const [sale] = await selectRows(tx, 'hck_sales', { where: 'id = $1', params: [parsed.data.saleId], forUpdate: true });
        if (!sale) throw new HttpError(400, 'Penjualan yang dipilih tidak ditemukan.');
        if (sale.status === 'DIBATALKAN') throw new HttpError(400, 'Penjualan yang dipilih sudah dibatalkan.');
        if (parsed.data.type === 'PEMASUKAN') {
          const linked = await selectRows(tx, 'hck_financial_transactions', { where: 'sale_id = $1', params: [sale.id] });
          const [balance] = computeSaleBalances(linked, [sale]);
          if (balance && balance.receivable <= 0) {
            throw new HttpError(409, `Penjualan ${sale.saleNumber} sudah lunas; pembayaran tidak dapat dihubungkan lagi.`);
          }
        }
      }
      const now = new Date().toISOString();
      const transaction: FinancialTransaction = {
        id: makeId('tx'),
        categoryId: category.id,
        categoryName: category.name,
        type: parsed.data.type,
        amount: roundCurrency(parsed.data.amount),
        transactionDate: parsed.data.transactionDate,
        description: parsed.data.description,
        saleId: parsed.data.saleId || undefined,
        attachmentRef: parsed.data.attachmentRef || '',
        verificationStatus: 'TERVERIFIKASI',
        createdByUserId: req.session!.userId,
        createdAt: now,
        updatedAt: now,
      };
      await insertFinancialTransaction(tx, transaction);
      const audit = await insertAudit(tx, auditFor(req, {
        action: 'CREATE_FINANCIAL_TRANSACTION',
        entity: 'FinancialTransaction',
        entityId: transaction.id,
        afterData: { type: transaction.type, amount: transaction.amount, description: transaction.description },
      }));
      return { transaction, audit };
    });
    res.status(201).json({ transaction: result.transaction });
  }));

  // ---------------------------------------------------------------- Verifikasi pemasukan yang menunggu (mis. DP dari Marketing)
  router.put('/admin/finance/transactions/:id/verification', requireAuth, ...deps.requireAdminPermission('manage_finance'), handle(async (req, res) => {
    const status = req.body?.status;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    if (status !== 'TERVERIFIKASI' && status !== 'DITOLAK') throw new HttpError(400, 'Status verifikasi harus TERVERIFIKASI atau DITOLAK.');
    if (status === 'DITOLAK' && note.length < 5) throw new HttpError(400, 'Alasan penolakan wajib diisi minimal 5 karakter.');
    const result = await runFinance(async (tx) => {
      const [current] = await selectRows(tx, 'hck_financial_transactions', { where: 'id = $1', params: [req.params.id], forUpdate: true });
      if (!current) throw new HttpError(404, 'Transaksi tidak ditemukan.');
      if (current.verificationStatus !== 'MENUNGGU') throw new HttpError(409, 'Transaksi ini sudah diverifikasi sebelumnya.');
      if (status === 'TERVERIFIKASI' && current.saleId && current.type === 'PEMASUKAN') {
        const [sale] = await selectRows(tx, 'hck_sales', { where: 'id = $1', params: [current.saleId], forUpdate: true });
        if (!sale) throw new HttpError(409, 'Penjualan untuk transaksi ini tidak ditemukan; tolak transaksi ini.');
        // Penjualan dibatalkan: DP tidak dikembalikan, jadi tetap boleh diverifikasi sebagai pemasukan (piutangnya sudah 0).
        const linked = sale.status === 'DIBATALKAN' ? [] : await selectRows(tx, 'hck_financial_transactions', { where: 'sale_id = $1', params: [sale.id] });
        const [balance] = sale.status === 'DIBATALKAN' ? [] : computeSaleBalances(linked, [sale]);
        if (balance && current.amount > balance.receivable) {
          throw new HttpError(409, `Nominal melebihi sisa piutang ${sale.saleNumber}; tolak transaksi ini atau koreksi penjualan.`);
        }
      }
      const now = new Date().toISOString();
      await tx.query('UPDATE hck_financial_transactions SET verification_status = $2, updated_at = $3 WHERE id = $1', [current.id, status, now]);
      const audit = await insertAudit(tx, auditFor(req, {
        action: status === 'TERVERIFIKASI' ? 'VERIFY_FINANCIAL_TRANSACTION' : 'REJECT_FINANCIAL_TRANSACTION',
        entity: 'FinancialTransaction',
        entityId: current.id,
        beforeData: { verificationStatus: current.verificationStatus },
        afterData: { verificationStatus: status, amount: current.amount, description: current.description, note },
      }));
      return { transaction: { ...current, verificationStatus: status as FinancialTransaction['verificationStatus'], updatedAt: now }, audit };
    });
    res.json({ transaction: result.transaction });
  }));

  // ---------------------------------------------------------------- Bukti transaksi (mis. bukti DP)
  router.get('/admin/finance/transactions/:id/proof', requireAuth, ...deps.requireAdminPermission('manage_finance'), handle(async (req, res) => {
    const [transaction] = await dbStore.withSql(({ db }) => selectRows(db, 'hck_financial_transactions', { where: 'id = $1', params: [req.params.id] }));
    if (!transaction?.proofStorageKey) return res.status(404).json({ error: 'Bukti transaksi tidak ditemukan.' });
    try {
      const file = await storageAdapter.readPrivateFile(transaction.proofStorageKey);
      if (!file) return res.status(404).json({ error: 'Berkas bukti transaksi tidak tersedia.' });
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
      res.type(file.mimeType).send(file.buffer);
    } catch (error) {
      console.error('[TransactionProofReadError]', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'Gagal memuat bukti transaksi.' });
    }
  }));
}
