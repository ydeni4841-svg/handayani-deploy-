import type {
  ApplicationStage,
  Customer,
  Commission,
  CustomerEmploymentType,
  CustomerMaritalStatus,
  DocumentCategory,
  Employee,
  FinanceRequest,
  FinanceRequestStatus,
  FinanceRequestTop,
  FinancialTransaction,
  RoleName,
  UserAccount,
  Sale,
  SalesTarget,
} from './types';

/**
 * Pegawai yang boleh menjadi PJ (penanggung jawab) konsumen, prospek, dan pengajuan.
 * Semua pegawai aktif yang terdaftar, APA PUN jabatannya (kebijakan 2026-11-26).
 * Pegawai nonaktif tidak bisa login, sehingga tidak bisa menangani konsumen.
 */
export function isEligiblePj(employee: Pick<Employee, 'isActive'>): boolean {
  return employee.isActive;
}

export function canAuthenticateUser(
  user: Pick<UserAccount, 'id' | 'role' | 'isActive'>,
  customer?: Pick<Customer, 'userId' | 'deletedAt'>
): boolean {
  if (!user.isActive) return false;
  if (user.role !== 'KONSUMEN') return true;
  return !customer || (customer.userId === user.id && !customer.deletedAt);
}

export function getRequiredCustomerDocumentCategories(
  employmentType?: CustomerEmploymentType,
  maritalStatus?: CustomerMaritalStatus
): DocumentCategory[] {
  const categories: DocumentCategory[] = employmentType === 'WIRASWASTA'
    ? ['KTP', 'KK', 'NPWP', 'NIB', 'REKENING_KORAN', 'PEMBUKUAN_KEUANGAN', 'DOKUMEN_USAHA']
    : ['KTP', 'KK', 'SURAT_KERJA', 'REKENING_KORAN', 'SLIP_GAJI', 'NPWP'];

  if (maritalStatus === 'MENIKAH') {
    categories.push('BUKU_NIKAH', 'KTP_PASANGAN');
  }
  return categories;
}

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  KTP: 'KTP',
  KK: 'Kartu Keluarga',
  NPWP: 'NPWP',
  SLIP_GAJI: 'Slip Gaji',
  SURAT_KERJA: 'Surat Keterangan Kerja',
  REKENING_KORAN: 'Rekening Koran',
  BUKU_NIKAH: 'Buku Nikah',
  KTP_PASANGAN: 'KTP Pasangan',
  NIB: 'NIB',
  PEMBUKUAN_KEUANGAN: 'Pembukuan Keuangan',
  DOKUMEN_USAHA: 'Dokumen Usaha',
  PENDUKUNG: 'Dokumen Lainnya',
};

/**
 * Nama berkas dokumen otomatis: "<NAMA DOKUMEN> <NAMA KONSUMEN>.<ext>", contoh "KTP MUHAMMAD.pdf",
 * "KK MUHAMMAD.jpg", "SLIP GAJI MUHAMMAD.pdf". Dokumen lainnya memakai keterangannya sebagai nama dokumen.
 */
export function buildDocumentFileName(
  category: DocumentCategory,
  customerName: string,
  mimeType: string,
  originalName = '',
  description = ''
): string {
  const clean = (value: string) => value
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const documentName = category === 'PENDUKUNG'
    ? clean(description) || 'DOKUMEN LAINNYA'
    : category.replace(/_/g, ' ');
  const extension = mimeType === 'application/pdf'
    ? 'pdf'
    : mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/jpeg'
        ? 'jpg'
        : (originalName.match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'bin').toLowerCase();
  const base = clean(`${documentName} ${clean(customerName)}`).toUpperCase().slice(0, 150).trim();
  return `${base || 'DOKUMEN'}.${extension}`;
}

export const APPLICATION_STAGE_ORDER: ApplicationStage[] = [
  'PENGAJUAN_DITERIMA',
  'MENUNGGU_SLIK_OJK',
  'SLIK_LOLOS',
  'VERIFIKASI_DATA',
  'VERIFIKASI_DOKUMEN',
  'PROSES_SURVEI',
  'PENGAJUAN_KE_BANK',
  'ANALISIS_BANK',
  'MENUNGGU_PERSETUJUAN',
  'SP3K',
  'AKAD',
  'SERAH_TERIMA',
];

/** Tahap yang menandakan konsumen sudah terverifikasi akad (final: tidak bisa dibatalkan / diajukan ulang). */
export const AKAD_LOCKED_STAGES: ApplicationStage[] = ['AKAD', 'SERAH_TERIMA'];

export function isAkadLockedStage(stage: ApplicationStage): boolean {
  return AKAD_LOCKED_STAGES.includes(stage);
}

/** True bila konsumen memiliki pengajuan yang sudah mencapai akad. */
export function customerHasAkad(applications: { customerId: string; stage: ApplicationStage }[], customerId: string): boolean {
  return applications.some((application) => application.customerId === customerId && isAkadLockedStage(application.stage));
}

export const APPLICATION_STAGE_LABELS: Record<ApplicationStage, string> = {
  PENGAJUAN_DITERIMA: 'Pengajuan Diterima',
  PENGAJUAN_DITOLAK: 'Pengajuan Ditolak',
  MENUNGGU_SLIK_OJK: 'Menunggu SLIK OJK',
  SLIK_LOLOS: 'Lolos SLIK OJK',
  SLIK_TIDAK_LOLOS: 'Tidak Lolos SLIK OJK',
  VERIFIKASI_DATA: 'Verifikasi Data',
  VERIFIKASI_DOKUMEN: 'Verifikasi Dokumen',
  PROSES_SURVEI: 'Proses Survei',
  PENGAJUAN_KE_BANK: 'Pengajuan ke Bank',
  ANALISIS_BANK: 'Analisis Bank',
  MENUNGGU_PERSETUJUAN: 'Menunggu Persetujuan',
  SP3K: 'SP3K',
  AKAD: 'Akad',
  SERAH_TERIMA: 'Serah Terima Rumah',
  DIBATALKAN: 'Pengajuan Dibatalkan',
};

/** Catatan sistem lama berisi kode tahap (mis. SERAH_TERIMA): tampilkan sebagai label yang mudah dibaca. */
export const humanizeStageCodes = (text: string): string =>
  text.replace(/[A-Z][A-Z0-9_]{3,}/g, (code) => (APPLICATION_STAGE_LABELS as Record<string, string>)[code] ?? code);

export const LEAD_STATUS_LABELS: Record<string, string> = {
  LEAD_BARU: 'Lead Baru',
  SUDAH_DIHUBUNGI: 'Sudah Dihubungi',
  TERTARIK: 'Tertarik',
  JADWAL_SURVEI: 'Jadwal Survei',
  NEGOSIASI: 'Negosiasi',
  PENGAJUAN: 'Pengajuan',
  BERHASIL_CLOSING: 'Berhasil Closing',
  TIDAK_BERHASIL: 'Tidak Berhasil',
};

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

export function formatRupiah(amount: number): string {
  if (!Number.isFinite(amount)) return 'Rp 0';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

export function formatCompactRupiah(amount: number): string {
  if (!Number.isFinite(amount) || amount === 0) return 'Rp 0';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    const val = (abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${sign}Rp ${val} M`;
  }
  if (abs >= 1_000_000) {
    const val = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${sign}Rp ${val} Jt`;
  }
  if (abs >= 1_000) {
    const val = Math.round(abs / 1_000);
    return `${sign}Rp ${val} Rb`;
  }
  return formatRupiah(amount);
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface DuplicateMatch {
  field: 'nik' | 'email' | 'phone';
  existingCustomerId: string;
  existingCustomerName: string;
}

export function detectDuplicateCustomer(
  existingCustomers: Customer[],
  candidate: { nik?: string; email?: string; phone?: string },
  excludeCustomerId?: string
): DuplicateMatch | null {
  const cleanNik = (candidate.nik || '').trim();
  const cleanEmail = (candidate.email || '').trim().toLowerCase();
  const cleanPhone = normalizePhone(candidate.phone || '');

  for (const cust of existingCustomers) {
    if (cust.deletedAt) continue;
    if (excludeCustomerId && cust.id === excludeCustomerId) continue;

    if (cleanNik && cust.nik && cust.nik.trim() === cleanNik) {
      return { field: 'nik', existingCustomerId: cust.id, existingCustomerName: cust.name };
    }
    if (cleanEmail && cust.email && cust.email.trim().toLowerCase() === cleanEmail) {
      return { field: 'email', existingCustomerId: cust.id, existingCustomerName: cust.name };
    }
    if (cleanPhone && cust.phone && normalizePhone(cust.phone) === cleanPhone) {
      return { field: 'phone', existingCustomerId: cust.id, existingCustomerName: cust.name };
    }
  }
  return null;
}

export function calculateCommissionAmount(
  dealPrice: number,
  ruleType: 'PERSENTASE' | 'NOMINAL',
  ruleValue: number
): number {
  if (dealPrice <= 0 || ruleValue < 0) return 0;
  if (ruleType === 'NOMINAL') {
    return roundCurrency(ruleValue);
  }
  // Decimal-safe integer-cent style arithmetic
  const priceCents = Math.round(dealPrice * 100);
  const basisPoints = Math.round(ruleValue * 100);
  const commissionCents = Math.round((priceCents * basisPoints) / 10000);
  return roundCurrency(commissionCents / 100);
}

export interface FinancialSummary {
  actualIncome: number;
  actualExpense: number;
  netCashFlow: number;
  pendingTransactionsCount: number;
  totalVerifiedSalesValue: number;
  totalReceivables: number;
  /** Hutang perusahaan: komisi belum dibayar + pengajuan keuangan KREDIT yang disetujui tapi belum dilunasi. */
  totalPayables: number;
  /** Rincian hutang: komisi marketing belum dibayar. */
  commissionPayables: number;
  /** Rincian hutang: pengajuan keuangan kredit yang belum lunas. */
  requestPayables: number;
}

export const FINANCE_REQUEST_TOP_LABELS: Record<FinanceRequestTop, string> = { CASH: 'Cash', KREDIT: 'Kredit' };

/**
 * Nama dokumen permohonan pengajuan keuangan, dibuat otomatis (nama berkas unggahan diabaikan):
 * "Pengajuan - <Kategori> - <Nama Pegawai> - <TOP> - <DD-MM-YYYY>.pdf".
 * Karakter yang dilarang di nama berkas (\ / : * ? " < > | dan kontrol) dibuang.
 */
export function financeRequestDocumentName(request: { categoryName: string; requesterName: string; top: FinanceRequestTop; requestDate: string }): string {
  const clean = (value: string) => value.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const [year, month, day] = String(request.requestDate || '').split('-');
  const date = year && month && day ? `${day}-${month}-${year}` : clean(String(request.requestDate || ''));
  const parts = ['Pengajuan', clean(request.categoryName || ''), clean(request.requesterName || ''), FINANCE_REQUEST_TOP_LABELS[request.top] || clean(String(request.top || '')), date]
    .filter(Boolean);
  return `${parts.join(' - ').slice(0, 190)}.pdf`;
}
export const FINANCE_REQUEST_STATUS_LABELS: Record<FinanceRequestStatus, string> = {
  MENUNGGU: 'Menunggu',
  DITOLAK: 'Ditolak',
  DISETUJUI: 'Disetujui',
  DICAIRKAN: 'Dicairkan',
  LUNAS: 'Lunas',
};
/** Label status yang memperhitungkan TOP (Disetujui cash = menunggu pencairan; kredit = hutang). */
export function financeRequestStatusLabel(request: Pick<FinanceRequest, 'status' | 'top'>): string {
  if (request.status === 'DISETUJUI') return request.top === 'CASH' ? 'Disetujui · menunggu pencairan' : 'Disetujui · hutang';
  return FINANCE_REQUEST_STATUS_LABELS[request.status];
}
/** Kategori pengeluaran untuk pengajuan kategori "Lainnya". */
export const OTHER_EXPENSE_CATEGORY = { id: 'fcat-out-6', name: 'Lainnya (Pengajuan Pegawai)', type: 'PENGELUARAN', description: 'Pengajuan keuangan pegawai di luar kategori baku' } as const;

/** Status komisi yang masih menjadi kewajiban bayar perusahaan. */
export const PAYABLE_COMMISSION_STATUSES: ReadonlyArray<Commission['status']> = ['MENUNGGU_VERIFIKASI', 'DISETUJUI'];

/** Kategori pemasukan yang dibuat otomatis saat penjualan dicatat (lihat POST /admin/sales). */
export const BOOKING_FEE_CATEGORY_ID = 'fcat-in-2';
/** Kategori pemasukan DP yang dicatat dari form "Pengajuan KPR ke bank". */
export const DOWN_PAYMENT_CATEGORY = { id: 'fcat-in-4', name: 'Uang Muka (DP)', type: 'PEMASUKAN', description: 'DP konsumen yang dicatat saat pengajuan KPR ke bank' } as const;

/** Status konfirmasi DP oleh manajemen keuangan (dihitung dari transaksi DP penjualan aktif). */
export type DownPaymentStatus = 'TERVERIFIKASI' | 'MENUNGGU' | 'DITOLAK' | 'BELUM_ADA';

export const DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE = 'DP belum dikonfirmasi manajemen keuangan';

/** Alasan SP3K belum bisa diproses karena DP; null = DP sudah dikonfirmasi. */
export function downPaymentBlockReason(status: DownPaymentStatus | undefined): string | null {
  switch (status) {
    case 'TERVERIFIKASI':
      return null;
    case 'MENUNGGU':
      return `${DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE}. Konfirmasi DP di menu Keuangan sebelum memproses SP3K.`;
    case 'DITOLAK':
      return `${DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE}: DP sebelumnya ditolak. Catat ulang DP (kategori Uang Muka) di menu Keuangan sebelum memproses SP3K.`;
    default:
      return `${DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE}: belum ada DP yang tercatat. Catat DP (kategori Uang Muka) di menu Keuangan sebelum memproses SP3K.`;
  }
}

/** Gabungan status beberapa transaksi DP: satu saja terverifikasi sudah cukup. */
export function summarizeDownPaymentStatus(statuses: string[]): DownPaymentStatus {
  if (statuses.includes('TERVERIFIKASI')) return 'TERVERIFIKASI';
  if (statuses.includes('MENUNGGU')) return 'MENUNGGU';
  if (statuses.includes('DITOLAK')) return 'DITOLAK';
  return 'BELUM_ADA';
}
/** Kategori pemasukan otomatis saat serah terima rumah (sisa piutang dianggap lunas). */
export const HANDOVER_SETTLEMENT_CATEGORY = { id: 'fcat-in-5', name: 'Pelunasan Serah Terima', type: 'PEMASUKAN', description: 'Sisa harga rumah yang dianggap lunas saat serah terima (pencairan KPR / pelunasan)' } as const;

export type SalePaymentStatus = 'LUNAS' | 'BELUM_LUNAS' | 'PERLU_DIPERIKSA';
export const SALE_PAYMENT_STATUS_LABELS: Record<SalePaymentStatus, string> = {
  LUNAS: 'Lunas',
  BELUM_LUNAS: 'Belum lunas',
  PERLU_DIPERIKSA: 'Perlu diperiksa',
};

export type SaleBalanceIssue = 'BOOKING_FEE_EXCEEDS_DEAL' | 'OVERPAID';

export interface SaleBalance {
  saleId: string;
  dealPrice: number;
  /** Total uang konsumen yang sudah diterima untuk penjualan ini (tanpa hitung ganda booking fee). */
  paid: number;
  /** Sisa yang belum tertagih, minimal 0. */
  receivable: number;
  /** Kelebihan bayar dibanding harga deal (indikasi salah input), minimal 0. */
  overpaid: number;
  /** DP terbayar: booking fee + DP (kategori Uang Muka) yang sudah terverifikasi. */
  dpPaid: number;
  /** Pemasukan terhubung yang masih menunggu verifikasi Admin (belum mengurangi piutang). */
  pendingIncome: number;
  status: SalePaymentStatus;
  issues: SaleBalanceIssue[];
}

/**
 * Saldo per penjualan aktif. Booking fee tersimpan di `sale.bookingFeePaid` DAN, sejak penjualan dicatat lewat
 * sistem, juga sebagai transaksi PEMASUKAN kategori booking fee yang terhubung ke penjualan. Agar tidak terhitung
 * dua kali, `bookingFeePaid` hanya dipakai untuk data lama yang belum punya transaksi booking fee.
 * Piutang dihitung per penjualan sehingga kelebihan bayar satu penjualan tidak menutupi piutang penjualan lain.
 */
export function computeSaleBalances(transactions: FinancialTransaction[], sales: Sale[]): SaleBalance[] {
  const linkedIncomeCents = new Map<string, number>();
  const dpCents = new Map<string, number>();
  const pendingCents = new Map<string, number>();
  const hasBookingFeeTx = new Set<string>();
  const add = (map: Map<string, number>, key: string, cents: number) => map.set(key, (map.get(key) || 0) + cents);
  for (const tx of transactions) {
    if (!tx.saleId || tx.type !== 'PEMASUKAN') continue;
    if (tx.categoryId === BOOKING_FEE_CATEGORY_ID) hasBookingFeeTx.add(tx.saleId);
    const cents = Math.round(tx.amount * 100);
    if (tx.verificationStatus === 'MENUNGGU') add(pendingCents, tx.saleId, cents);
    if (tx.verificationStatus !== 'TERVERIFIKASI') continue;
    add(linkedIncomeCents, tx.saleId, cents);
    if (tx.categoryId === BOOKING_FEE_CATEGORY_ID || tx.categoryId === DOWN_PAYMENT_CATEGORY.id) add(dpCents, tx.saleId, cents);
  }

  const balances: SaleBalance[] = [];
  for (const sale of sales) {
    if (sale.status === 'DIBATALKAN') continue;
    const dealCents = Math.round(sale.dealPrice * 100);
    const bookingCents = Math.round(sale.bookingFeePaid * 100);
    const legacyBookingCents = hasBookingFeeTx.has(sale.id) ? 0 : bookingCents;
    const paidCents = (linkedIncomeCents.get(sale.id) || 0) + legacyBookingCents;
    const issues: SaleBalanceIssue[] = [];
    if (bookingCents > dealCents) issues.push('BOOKING_FEE_EXCEEDS_DEAL');
    if (paidCents > dealCents) issues.push('OVERPAID');
    const status: SalePaymentStatus = issues.length > 0 ? 'PERLU_DIPERIKSA' : paidCents >= dealCents ? 'LUNAS' : 'BELUM_LUNAS';
    balances.push({
      saleId: sale.id,
      dealPrice: roundCurrency(dealCents / 100),
      paid: roundCurrency(paidCents / 100),
      receivable: roundCurrency(Math.max(0, dealCents - paidCents) / 100),
      overpaid: roundCurrency(Math.max(0, paidCents - dealCents) / 100),
      dpPaid: roundCurrency(((dpCents.get(sale.id) || 0) + legacyBookingCents) / 100),
      pendingIncome: roundCurrency((pendingCents.get(sale.id) || 0) / 100),
      status,
      issues,
    });
  }
  return balances;
}

export function computeFinancialSummary(
  transactions: FinancialTransaction[],
  sales: Sale[],
  commissions: Pick<Commission, 'amount' | 'status'>[] = [],
  financeRequests: Pick<FinanceRequest, 'amount' | 'status' | 'top'>[] = []
): FinancialSummary {
  let incomeCents = 0;
  let expenseCents = 0;
  let pendingTransactionsCount = 0;

  for (const tx of transactions) {
    if (tx.verificationStatus === 'MENUNGGU') {
      pendingTransactionsCount += 1;
      continue;
    }
    if (tx.verificationStatus !== 'TERVERIFIKASI') continue;
    const cents = Math.round(tx.amount * 100);
    if (tx.type === 'PEMASUKAN') {
      incomeCents += cents;
    } else if (tx.type === 'PENGELUARAN') {
      expenseCents += cents;
    }
  }

  const commissionCents = commissions
    .filter((commission) => PAYABLE_COMMISSION_STATUSES.includes(commission.status))
    .reduce((sum, commission) => sum + Math.round(commission.amount * 100), 0);
  // Pengajuan KREDIT yang disetujui = hutang sampai dilunasi (status LUNAS).
  const requestCents = financeRequests
    .filter((request) => request.top === 'KREDIT' && request.status === 'DISETUJUI')
    .reduce((sum, request) => sum + Math.round(request.amount * 100), 0);

  let totalSalesCents = 0;
  let receivablesCents = 0;
  for (const balance of computeSaleBalances(transactions, sales)) {
    totalSalesCents += Math.round(balance.dealPrice * 100);
    receivablesCents += Math.round(balance.receivable * 100);
  }

  return {
    actualIncome: roundCurrency(incomeCents / 100),
    actualExpense: roundCurrency(expenseCents / 100),
    netCashFlow: roundCurrency((incomeCents - expenseCents) / 100),
    pendingTransactionsCount,
    totalVerifiedSalesValue: roundCurrency(totalSalesCents / 100),
    totalReceivables: roundCurrency(receivablesCents / 100),
    totalPayables: roundCurrency((commissionCents + requestCents) / 100),
    commissionPayables: roundCurrency(commissionCents / 100),
    requestPayables: roundCurrency(requestCents / 100),
  };
}

export function canEmployeeAccessCustomerDetail(
  actorRole: RoleName,
  actorEmployeeId: string | undefined,
  customer: Pick<Customer, 'employeeId' | 'userId' | 'deletedAt'>,
  actorUserId?: string
): boolean {
  if (customer.deletedAt && actorRole !== 'ADMIN') return false;
  if (actorRole === 'ADMIN') return true;
  if (actorRole === 'PEGAWAI') {
    return Boolean(actorEmployeeId && customer.employeeId === actorEmployeeId);
  }
  if (actorRole === 'KONSUMEN') {
    return Boolean(actorUserId && customer.userId === actorUserId);
  }
  return false;
}

export function canAdvanceToStage(
  nextStage: ApplicationStage,
  bankApprovalStatus: 'BELUM_DIAJUKAN' | 'DALAM_PROSES' | 'DISETUJUI' | 'DITOLAK',
  actorRole: RoleName
): { allowed: boolean; reason?: string } {
  if (actorRole === 'KONSUMEN') {
    return { allowed: false, reason: 'Konsumen tidak memiliki hak mengubah tahap pengajuan.' };
  }
  // Do not assume KPR approval happens automatically just because earlier stages completed
  if ((nextStage === 'AKAD' || nextStage === 'SERAH_TERIMA') && bankApprovalStatus !== 'DISETUJUI') {
    return {
      allowed: false,
      reason: 'Tahap Akad / Serah Terima memerlukan persetujuan KPR/pembayaran diverifikasi terlebih dahulu.',
    };
  }
  return { allowed: true };
}

export function getDefaultWhatsappNumber(): string {
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const nodeEnv = typeof process !== 'undefined' ? process.env : undefined;
  const raw = viteEnv?.NEXT_PUBLIC_WHATSAPP_NUMBER || nodeEnv?.NEXT_PUBLIC_WHATSAPP_NUMBER || '628110000000';
  return normalizePhone(raw) || '628110000000';
}

export function buildWhatsappFallbackUrl(phone: string, message: string): string {
  const normalized = normalizePhone(phone) || getDefaultWhatsappNumber();
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

/** Unit tersedia ditampilkan di atas, unit tidak tersedia (dipesan/terjual) di bawah, lalu urut kode blok. */
export function sortUnitsByAvailability<T extends { status: string; blockCode: string }>(units: T[]): T[] {
  return [...units].sort((left, right) => {
    const rank = (unit: T) => (unit.status === 'TERSEDIA' ? 0 : 1);
    return rank(left) - rank(right) || left.blockCode.localeCompare(right.blockCode, 'id', { numeric: true });
  });
}

/**
 * Katalog publik: hanya blok berstatus TERSEDIA yang ditampilkan (DIPESAN/TERJUAL dianggap habis),
 * dan tipe rumah hanya ditampilkan bila masih punya minimal satu blok tersedia. Blok DIPESAN otomatis
 * muncul lagi saat pengajuannya dibatalkan/ditolak (status kembali TERSEDIA).
 * Dipakai server (/public/bootstrap) sebagai sumber kebenaran dan oleh halaman publik sebagai pengaman.
 */
export function filterAvailableCatalog<
  T extends { id: string },
  U extends { houseTypeId: string; status: string },
>(houseTypes: T[], houseUnits: U[]): { houseTypes: T[]; houseUnits: U[] } {
  const availableUnits = houseUnits.filter((unit) => unit.status === 'TERSEDIA');
  const typeIdsWithStock = new Set(availableUnits.map((unit) => unit.houseTypeId));
  const visibleTypes = houseTypes.filter((type) => typeIdsWithStock.has(type.id));
  const visibleTypeIds = new Set(visibleTypes.map((type) => type.id));
  return {
    houseTypes: visibleTypes,
    // Blok yatim (tipe sudah dihapus) tidak ikut terkirim.
    houseUnits: availableUnits.filter((unit) => visibleTypeIds.has(unit.houseTypeId)),
  };
}

/** Tampilkan kode blok dengan awalan "Blok" tanpa menggandakannya bila kode sudah memuatnya. */
export function formatBlockLabel(blockCode: string): string {
  const code = blockCode.trim();
  return /^blok\b/i.test(code) ? code : `Blok ${code}`;
}

// ---------------------------------------------------------------- Target penjualan bulanan (unit)

export const SALES_TARGET_MAX_UNITS = 10_000;
const PERIOD_PATTERN = /^(20\d{2})-(0[1-9]|1[0-2])$/;

/** Bulan YYYY-MM yang valid (2000–2099). */
export function isValidSalesPeriod(value: unknown): value is string {
  return typeof value === 'string' && PERIOD_PATTERN.test(value);
}

/** Bulan berjalan menurut waktu Jakarta (YYYY-MM). */
export function currentSalesPeriod(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).format(now).slice(0, 7);
}

export const salesTargetId = (employeeId: string, period: string) => `st-${employeeId}-${period}`;

/** Label bulan, mis. "Desember 2026". */
export function formatSalesPeriod(period: string): string {
  if (!isValidSalesPeriod(period)) return period;
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export type SalesTargetSource = 'SET' | 'INHERITED' | 'DEFAULT';

/**
 * Target unit yang berlaku untuk bulan `period`:
 * - SET       : diisi Admin untuk bulan itu,
 * - INHERITED : bulan itu belum diisi → memakai target bulan terakhir sebelumnya,
 * - DEFAULT   : belum pernah diisi → target bawaan data pegawai.
 */
export function effectiveSalesTarget(
  targets: Array<Pick<SalesTarget, 'employeeId' | 'period' | 'targetUnits'>>,
  employee: Pick<Employee, 'id' | 'targetMonthlyUnits'>,
  period: string
): { targetUnits: number; source: SalesTargetSource; fromPeriod?: string } {
  let latest: Pick<SalesTarget, 'period' | 'targetUnits'> | null = null;
  for (const target of targets) {
    if (target.employeeId !== employee.id || target.period > period) continue;
    if (target.period === period) return { targetUnits: target.targetUnits, source: 'SET', fromPeriod: period };
    if (!latest || target.period > latest.period) latest = target;
  }
  if (latest) return { targetUnits: latest.targetUnits, source: 'INHERITED', fromPeriod: latest.period };
  return { targetUnits: Math.max(0, Math.floor(employee.targetMonthlyUnits || 0)), source: 'DEFAULT' };
}

/** Penjualan aktif (tidak dibatalkan) seorang pegawai yang tanggal penjualannya jatuh di bulan `period`. */
export function salesInPeriod<T extends Pick<Sale, 'employeeId' | 'status' | 'saleDate'>>(sales: T[], employeeId: string, period: string): T[] {
  return sales.filter((sale) => sale.employeeId === employeeId && sale.status !== 'DIBATALKAN' && (sale.saleDate || '').slice(0, 7) === period);
}

/** Persentase capaian (dibulatkan); target 0 → null (tidak ada target). */
export function salesAchievementPct(achieved: number, target: number): number | null {
  return target > 0 ? Math.round((achieved / target) * 100) : null;
}
