import { passwordPolicyError } from './passwordPolicy.ts';
import { z } from 'zod';
import { NIK_ERROR, normalizePhoneStrict } from './identityNumbers.ts';

/** Nomor HP wajib: hanya angka, awalan 0 → 62, harus diawali 62, total 12–14 angka. Nilai keluaran sudah dinormalisasi. */
export const phoneField = () =>
  z.string().max(40, 'Nomor HP terlalu panjang').transform((value, ctx) => {
    const result = normalizePhoneStrict(value);
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: result.error });
      return z.NEVER;
    }
    return result.value;
  });

/** Nomor HP opsional: kosong diperbolehkan, bila diisi aturannya sama dengan {@link phoneField}. */
export const optionalPhoneField = () =>
  z.string().max(40, 'Nomor HP terlalu panjang').transform((value, ctx) => {
    if (!value.trim()) return '';
    const result = normalizePhoneStrict(value);
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: result.error });
      return z.NEVER;
    }
    return result.value;
  });

/** NIK wajib: tepat 16 angka. */
export const nikField = () => z.string().trim().regex(/^\d{16}$/, NIK_ERROR);

/** NIK opsional: kosong diperbolehkan, bila diisi harus tepat 16 angka. */
export const optionalNikField = () => z.string().trim().refine((value) => value === '' || /^\d{16}$/.test(value), NIK_ERROR);

/** Password BARU (daftar/buat akun/ganti/reset): kebijakan di src/shared/passwordPolicy.ts (audit SEC-006). */
const newPasswordField = () =>
  z.string().superRefine((value, ctx) => {
    const error = passwordPolicyError(value);
    if (error) ctx.addIssue({ code: 'custom', message: error });
  });

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Username atau email wajib diisi').max(180),
  password: z.string().min(6, 'Password minimal 6 karakter').max(128),
  rememberMe: z.boolean().optional().default(false),
});

export const createLeadSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120),
  phone: phoneField(),
  email: z.string().trim().email('Format email tidak valid').max(180).optional().or(z.literal('')),
  message: z.string().trim().max(1000).optional().default(''),
  source: z.string().trim().min(1).max(64).default('WEBSITE_KONTAK'),
  projectId: z.string().trim().max(128).optional(),
  houseTypeId: z.string().trim().max(128).optional(),
});

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Nama konsumen minimal 2 karakter').max(120),
  nik: optionalNikField().optional().default(''),
  phone: phoneField(),
  email: z.string().trim().email('Format email tidak valid').max(180).optional().or(z.literal('')),
  address: z.string().trim().max(300).optional().default(''),
  occupation: z.string().trim().max(120).optional().default(''),
  employmentType: z.enum(['KARYAWAN_PNS', 'WIRASWASTA']).optional(),
  maritalStatus: z.enum(['MENIKAH', 'BELUM_MENIKAH_CERAI']).optional(),
  monthlyIncome: z.coerce.number().min(0).max(10_000_000_000).optional().default(0),
  familyInfo: z.string().trim().max(500).optional().default(''),
  leadSource: z.string().trim().max(80).default('LANGSUNG'),
  interestedProductId: z.string().trim().max(128).optional().default(''),
  leadStatus: z.enum([
    'LEAD_BARU',
    'SUDAH_DIHUBUNGI',
    'TERTARIK',
    'JADWAL_SURVEI',
    'NEGOSIASI',
    'PENGAJUAN',
    'BERHASIL_CLOSING',
    'TIDAK_BERHASIL',
  ]).default('LEAD_BARU'),
  notes: z.string().trim().max(1000).optional().default(''),
});

/**
 * Update parsial: field yang TIDAK dikirim harus tetap undefined. (`createCustomerSchema.partial()` masih
 * menerapkan `.default()` sehingga edit sebagian diam-diam mengosongkan NIK, alamat, status prospek,
 * produk diminati, dll.) Aturan panjang/format sama dengan skema pembuatan.
 */
export const updateCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Nama konsumen minimal 2 karakter').max(120).optional(),
  nik: optionalNikField().optional(),
  phone: phoneField().optional(),
  email: z.string().trim().email('Format email tidak valid').max(180).optional().or(z.literal('')),
  address: z.string().trim().max(300).optional(),
  occupation: z.string().trim().max(120).optional(),
  employmentType: z.enum(['KARYAWAN_PNS', 'WIRASWASTA']).optional(),
  maritalStatus: z.enum(['MENIKAH', 'BELUM_MENIKAH_CERAI']).optional(),
  monthlyIncome: z.coerce.number().min(0).max(10_000_000_000).optional(),
  familyInfo: z.string().trim().max(500).optional(),
  leadSource: z.string().trim().max(80).optional(),
  interestedProductId: z.string().trim().max(128).optional(),
  leadStatus: createCustomerSchema.shape.leadStatus.unwrap().optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const createApplicationSchema = z.object({
  customerId: z.string().trim().max(128).optional(),
  projectId: z.string().trim().min(1, 'Proyek wajib dipilih').max(128),
  houseTypeId: z.string().trim().min(1, 'Tipe rumah wajib dipilih').max(128),
  houseUnitId: z.string().trim().max(128).optional().default(''),
  applicantName: z.string().trim().min(2, 'Nama lengkap wajib diisi').max(120),
  nik: nikField(),
  applicantPhone: phoneField(),
  applicantEmail: z.string().trim().email('Email tidak valid').max(180),
  address: z.string().trim().min(5, 'Alamat wajib diisi').max(300),
  occupation: z.string().trim().min(2, 'Pekerjaan wajib diisi').max(120),
  monthlyIncome: z.coerce.number().min(0, 'Penghasilan tidak valid').max(10_000_000_000),
  familyInfo: z.string().trim().max(500).optional().default(''),
  additionalNotes: z.string().trim().max(1000).optional().default(''),
  initialDocuments: z.object({
    KTP: z.object({
      originalName: z.string().trim().min(1).max(180),
      mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
      base64Data: z.string().min(1).max(5_600_000),
    }),
    KK: z.object({
      originalName: z.string().trim().min(1).max(180),
      mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
      base64Data: z.string().min(1).max(5_600_000),
    }),
  }).optional(),
});

export const createSurveyScheduleSchema = z.object({
  scheduledAt: z.string().trim().min(16).max(32),
  locationNote: z.string().trim().min(3).max(300),
  customerNote: z.string().trim().max(1000).optional().default(''),
});

export const createSaleSchema = z.object({
  customerId: z.string().trim().min(1, 'Konsumen wajib dipilih').max(128),
  employeeId: z.string().trim().min(1, 'Marketing wajib dipilih').max(128),
  projectId: z.string().trim().min(1).max(128),
  houseTypeId: z.string().trim().min(1).max(128),
  houseUnitId: z.string().trim().min(1, 'Unit wajib dipilih').max(128),
  applicationId: z.string().trim().max(128).optional(),
  dealPrice: z.coerce.number().positive('Harga transaksi harus lebih dari 0'),
  bookingFeePaid: z.coerce.number().min(0).default(0),
  paymentMethod: z.enum(['KPR', 'CASH_KERAS', 'CASH_BERTAHAP']),
  saleDate: z.string().trim().min(8).max(32),
  commissionRuleType: z.enum(['PERSENTASE', 'NOMINAL']).default('PERSENTASE'),
  commissionRuleValue: z.coerce.number().min(0).default(2),
});

/** Koreksi nominal penjualan yang salah input. Alasan wajib karena tercatat di audit log. */
export const correctSaleSchema = z
  .object({
    dealPrice: z.coerce.number().positive('Harga deal harus lebih dari 0').max(1_000_000_000_000, 'Harga deal terlalu besar'),
    bookingFeePaid: z.coerce.number().min(0, 'Booking fee tidak boleh negatif'),
    reason: z.string().trim().min(10, 'Alasan koreksi minimal 10 karakter').max(500),
  })
  .refine((value) => value.bookingFeePaid <= value.dealPrice, {
    message: 'Booking fee tidak boleh melebihi harga deal.',
    path: ['bookingFeePaid'],
  });

export const createFinancialTransactionSchema = z.object({
  categoryId: z.string().trim().min(1, 'Kategori wajib dipilih').max(128),
  type: z.enum(['PEMASUKAN', 'PENGELUARAN']),
  amount: z.coerce.number().positive('Nominal harus lebih besar dari 0').max(100_000_000_000),
  transactionDate: z.string().trim().min(8).max(32),
  description: z.string().trim().min(3, 'Keterangan wajib diisi').max(500),
  saleId: z.string().trim().max(128).optional(),
  attachmentRef: z.string().trim().max(260).optional(),
});

export const createUserAccountSchema = z.object({
  username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, garis bawah, atau strip'),
  email: z.string().trim().email('Email tidak valid').max(180),
  name: z.string().trim().min(2).max(120),
  password: newPasswordField(),
  role: z.enum(['ADMIN', 'PEGAWAI', 'KONSUMEN']),
  phone: optionalPhoneField().optional().default(''),
  position: z.string().trim().max(80).optional().default('Marketing Executive'),
  targetMonthlyUnits: z.coerce.number().min(0).max(500).optional().default(2),
  targetMonthlyRevenue: z.coerce.number().min(0).optional().default(1_000_000_000),
  commissionRatePercent: z.coerce.number().min(0).max(50).optional().default(2),
  employeeId: z.string().trim().max(128).optional(),
  employmentType: z.enum(['KARYAWAN_PNS', 'WIRASWASTA']).optional(),
  maritalStatus: z.enum(['MENIKAH', 'BELUM_MENIKAH_CERAI']).optional(),
  leadSource: z.string().trim().max(80).optional(),
  customerNotes: z.string().trim().max(1000).optional(),
});

export const customerRegistrationSchema = z.object({
  name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120),
  employmentType: z.enum(['KARYAWAN_PNS', 'WIRASWASTA']),
  maritalStatus: z.enum(['MENIKAH', 'BELUM_MENIKAH_CERAI']),
  username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, garis bawah, atau strip'),
  email: z.string().trim().email('Email tidak valid').max(180),
  password: newPasswordField(),
  phone: phoneField(),
  employeeId: z.string().trim().min(1, 'Marketing pendamping wajib dipilih').max(128),
});

export const createJobApplicationSchema = z.object({
  vacancyId: z.string().trim().min(1).max(128),
  applicantName: z.string().trim().min(2, 'Nama lengkap wajib diisi').max(120),
  email: z.string().trim().email('Format email tidak valid').max(180),
  phone: phoneField(),
  coverLetter: z.string().trim().max(2000).optional().default(''),
});

const nonNegativeNumber = (label: string, max = 1_000_000_000_000) =>
  z.coerce.number({ error: `${label} harus berupa angka` }).finite().min(0, `${label} tidak boleh negatif`).max(max, `${label} terlalu besar`);

export const houseTypeSchema = z.object({
  name: z.string().trim().min(2, 'Nama rumah minimal 2 karakter').max(120),
  location: z.string().trim().min(2, 'Lokasi wajib diisi').max(200),
  typeLabel: z.string().trim().min(1, 'Tipe rumah wajib diisi').max(40),
  price: nonNegativeNumber('Harga'),
  installment10: nonNegativeNumber('Cicilan 10 tahun'),
  installment15: nonNegativeNumber('Cicilan 15 tahun'),
  installment20: nonNegativeNumber('Cicilan 20 tahun'),
  landArea: nonNegativeNumber('Luas tanah', 100_000).int('Luas tanah harus bilangan bulat'),
  buildingArea: nonNegativeNumber('Luas bangunan', 100_000).int('Luas bangunan harus bilangan bulat'),
  bedrooms: nonNegativeNumber('Kamar tidur', 50).int('Kamar tidur harus bilangan bulat'),
  bathrooms: nonNegativeNumber('Kamar mandi', 50).int('Kamar mandi harus bilangan bulat'),
  specifications: z.array(z.string().trim().min(1).max(300)).max(40, 'Maksimal 40 poin spesifikasi').default([]),
  imageUrl: z.string().trim().max(500).optional().default(''),
  description: z.string().trim().max(2000).optional().default(''),
  projectId: z.string().trim().max(128).optional(),
});

export const updateHouseTypeSchema = houseTypeSchema.partial();
