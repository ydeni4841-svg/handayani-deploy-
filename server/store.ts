import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from './security.ts';
import { getDatabaseConfig } from './database.ts';
import { NeonPostgresAdapter, buildNeonPoolConfig } from './neon-store.ts';
import { createPgliteDatabase, openConfiguredDatabase, type DatabaseDriverName, type SqlExecutor } from './db/sql.ts';
import {
  DEFAULT_HOME_CONTENT,
  DEFAULT_PROFILE_CONTENT,
  DEFAULT_PUBLIC_NAVIGATION,
} from '../src/shared/public-content.ts';
import type {
  Application,
  ApplicationStatusHistory,
  EmployeeAttendance,
  AuditLog,
  ChatConversation,
  ChatMessage,
  Commission,
  CommissionPayment,
  Customer,
  DocumentRecord,
  Employee,
  FaqItem,
  FinancialCategory,
  FinanceRequest,
  SalesTarget,
  FinancialTransaction,
  HouseType,
  HouseUnit,
  JobApplication,
  JobVacancy,
  Lead,
  LeadActivity,
  NewsArticle,
  NotificationItem,
  Project,
  RolePermission,
  Sale,
  Survey,
  UserAccount,
  WebsiteSetting,
} from '../src/shared/types.ts';

export interface DatabaseState {
  roles: RolePermission[];
  users: UserAccount[];
  employees: Employee[];
  attendanceRecords: EmployeeAttendance[];
  customers: Customer[];
  projects: Project[];
  houseTypes: HouseType[];
  houseUnits: HouseUnit[];
  leads: Lead[];
  leadActivities: LeadActivity[];
  applications: Application[];
  applicationStatusHistories: ApplicationStatusHistory[];
  documents: DocumentRecord[];
  surveys: Survey[];
  sales: Sale[];
  commissions: Commission[];
  commissionPayments: CommissionPayment[];
  financialCategories: FinancialCategory[];
  financialTransactions: FinancialTransaction[];
  financeRequests: FinanceRequest[];
  salesTargets: SalesTarget[];
  chatConversations: ChatConversation[];
  chatMessages: ChatMessage[];
  notifications: NotificationItem[];
  news: NewsArticle[];
  faqs: FaqItem[];
  jobVacancies: JobVacancy[];
  jobApplications: JobApplication[];
  websiteSettings: WebsiteSetting;
  auditLogs: AuditLog[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
/** Ekspor lama (sebelum migrasi SQL). Hanya dibaca SEKALI untuk impor awal ke database kosong. */
const LEGACY_DB_FILE = path.join(DATA_DIR, 'db.json');
/** Folder database PostgreSQL lokal (PGlite) untuk dev bila DATABASE_URL kosong. */
const PGLITE_DIR = path.join(DATA_DIR, 'pgdata');

/**
 * Konteks SQL untuk route. Semua data dibaca & ditulis langsung ke PostgreSQL; tidak ada cache memori.
 */
export interface SqlContext {
  db: SqlExecutor;
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

/** Mutex FIFO sederhana untuk satu proses. */
class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.tail;
    this.tail = previous.then(() => next);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

/** Password default khusus development; di production wajib diganti lewat env SEED_*_PASSWORD. */
const DEV_SEED_PASSWORDS = {
  admin: 'AdminHCK2026!',
  employee: 'PegawaiHCK2026!',
  customer: 'KonsumenHCK2026!',
} as const;

export function createInitialSeed(): DatabaseState {
  const now = new Date().toISOString();
  const seedPassword = (
    envName: 'SEED_ADMIN_PASSWORD' | 'SEED_EMPLOYEE_PASSWORD' | 'SEED_CUSTOMER_PASSWORD',
    developmentPassword: string
  ): string => {
    const configured = process.env[envName]?.trim();
    if (process.env.NODE_ENV === 'production') {
      if (!configured || configured.length < 12) {
        throw new Error(`${envName} wajib diset minimal 12 karakter saat mode production.`);
      }
      return configured;
    }
    return configured || developmentPassword;
  };

  const adminSeedPassword = seedPassword('SEED_ADMIN_PASSWORD', DEV_SEED_PASSWORDS.admin);
  const employeeSeedPassword = seedPassword('SEED_EMPLOYEE_PASSWORD', DEV_SEED_PASSWORDS.employee);
  const customerSeedPassword = seedPassword('SEED_CUSTOMER_PASSWORD', DEV_SEED_PASSWORDS.customer);

  const roles: RolePermission[] = [
    {
      id: 'ADMIN',
      label: 'Administrator Utama',
      permissions: [
        'manage_users',
        'manage_employees',
        'manage_customers',
        'manage_products',
        'manage_applications',
        'manage_sales',
        'manage_commissions',
        'manage_finance',
        'manage_cms',
        'view_audit_log',
      ],
    },
    {
      id: 'PEGAWAI',
      label: 'Marketing & Staf Lapangan',
      permissions: [
        'view_own_customers',
        'create_customer',
        'manage_own_leads',
        'view_own_sales',
        'view_own_commissions',
        'chat_assigned_customers',
      ],
    },
    {
      id: 'KONSUMEN',
      label: 'Calon Pembeli / Konsumen',
      permissions: [
        'view_own_profile',
        'submit_application',
        'upload_own_documents',
        'view_own_progress',
        'chat_assigned_marketing',
      ],
    },
  ];

  const users: UserAccount[] = [
    {
      id: 'usr-admin-1',
      username: 'admin',
      email: 'admin@handayanicitra.co.id',
      name: 'Direktur Operasional (Admin)',
      role: 'ADMIN',
      isActive: true,
      passwordHash: hashPassword(adminSeedPassword),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-admin-owner',
      username: 'owner',
      email: 'deniyansahagroteknologi@gmail.com',
      name: 'Pemilik & Super Admin',
      role: 'ADMIN',
      isActive: true,
      passwordHash: hashPassword(adminSeedPassword),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-emp-1',
      username: 'marketing1',
      email: 'pegawai1@handayanicitra.co.id',
      name: 'Rendra Pratama',
      role: 'PEGAWAI',
      isActive: true,
      passwordHash: hashPassword(employeeSeedPassword),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-emp-2',
      username: 'marketing2',
      email: 'pegawai2@handayanicitra.co.id',
      name: 'Nadia Kusuma',
      role: 'PEGAWAI',
      isActive: true,
      passwordHash: hashPassword(employeeSeedPassword),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-cust-1',
      username: 'konsumen1',
      email: 'konsumen1@example.com',
      name: 'Adi Nugroho',
      role: 'KONSUMEN',
      isActive: true,
      passwordHash: hashPassword(customerSeedPassword),
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-cust-2',
      username: 'konsumen2',
      email: 'konsumen2@example.com',
      name: 'Siti Rahmawati',
      role: 'KONSUMEN',
      isActive: true,
      passwordHash: hashPassword(customerSeedPassword),
      createdAt: now,
      updatedAt: now,
    },
  ];

  const employees: Employee[] = [
    {
      id: 'emp-1',
      userId: 'usr-emp-1',
      name: 'Rendra Pratama',
      email: 'pegawai1@handayanicitra.co.id',
      phone: '6281234567801',
      position: 'Senior Marketing Executive',
      targetMonthlyUnits: 3,
      targetMonthlyRevenue: 1500000000,
      commissionRatePercent: 2.0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'emp-2',
      userId: 'usr-emp-2',
      name: 'Nadia Kusuma',
      email: 'pegawai2@handayanicitra.co.id',
      phone: '6281234567802',
      position: 'Marketing & KPR Specialist',
      targetMonthlyUnits: 2,
      targetMonthlyRevenue: 1000000000,
      commissionRatePercent: 2.0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const projects: Project[] = [
    {
      id: 'proj-1',
      slug: 'khatulistiwa-residence',
      name: 'Khatulistiwa Residence',
      tagline: 'Hunian Tropis Modern dengan Tata Kawasan Terintegrasi',
      description:
        'Kawasan hunian perdana PT Handayani Citra Khatulistiwa yang memadukan arsitektur minimalis tropis, sistem keamanan satu pintu, jaringan utilitas tertata, dan ruang terbuka hijau keluarga. Spesifikasi detail, harga resmi, dan nomor legalitas dapat diperbarui langsung oleh Administrator.',
      address: 'Jl. Khatulistiwa Raya No. 88 (Alamat Lengkap Dapat Diperbarui Admin)',
      city: 'Pontianak',
      latitude: -0.0263,
      longitude: 109.3425,
      accessDirections:
        '10 menit dari pusat kota melalui jalur arteri utama, akses jalan lingkungan lebar 8 meter cor beton.',
      nearbyFacilities: [
        'Akses Transportasi & Jalan Utama (5 menit)',
        'Fasilitas Pendidikan & Sekolah (7 menit)',
        'Rumah Sakit & Klinik Kesehatan (10 menit)',
        'Pusat Perbelanjaan & Pasar Modern (8 menit)',
      ],
      facilities: [
        'One Gate System & Pos Keamanan 24 Jam',
        'Clubhouse & Ruang Pertemuan Warga',
        'Taman Bermain Anak & Jogging Track',
        'Drainase Tertutup & Jalan Lingkungan Cor Beton',
      ],
      legalityNote:
        '[Perlu Diisi Admin] Sertifikat Induk SHGB / IMB-PBG dan nomor perizinan resmi proyek diisi melalui Dashboard Admin.',
      heroImage: '/src/assets/images/hero_residence_estate_1795026222003.jpg',
      galleryImages: [
        '/src/assets/images/hero_residence_estate_1795026222003.jpg',
        '/src/assets/images/house_type_aurora_1795026222839.jpg',
        '/src/assets/images/house_type_boulevard_1795026223052.jpg',
        '/src/assets/images/facility_clubhouse_park_1795026223531.jpg',
      ],
      status: 'AKTIF',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const houseTypes: HouseType[] = [
    {
      id: 'ht-1',
      projectId: 'proj-1',
      name: 'Tipe Boulevard 45/72',
      slug: 'tipe-boulevard-45-72',
      price: 0,
      priceNote: 'Hubungi Marketing / Harga Resmi Diatur Admin',
      landArea: 72,
      buildingArea: 45,
      bedrooms: 2,
      bathrooms: 1,
      carport: 1,
      floors: 1,
      specifications: [
        'Pondasi & struktur beton bertulang (detail teknis dapat disesuaikan Admin)',
        'Dinding bata ringan plester aci finishing cat eksterior tahan cuaca',
        'Rangka atap baja ringan & penutup atap modern',
        'Lantai granit 60x60 cm & sanitair standar modern',
        'Listrik & air bersih siap sambung (kapasitas sesuai ketentuan proyek)',
      ],
      floorPlanImage: '/src/assets/images/house_type_boulevard_1795026223052.jpg',
      imageUrl: '/src/assets/images/house_type_boulevard_1795026223052.jpg',
      description:
        'Unit satu lantai fungsional untuk keluarga muda dengan pencahayaan alami optimal, taman depan, dan carport lapang.',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ht-2',
      projectId: 'proj-1',
      name: 'Tipe Aurora 60/90',
      slug: 'tipe-aurora-60-90',
      price: 0,
      priceNote: 'Hubungi Marketing / Harga Resmi Diatur Admin',
      landArea: 90,
      buildingArea: 60,
      bedrooms: 3,
      bathrooms: 2,
      carport: 2,
      floors: 2,
      specifications: [
        'Konsep 2 lantai dengan ruang keluarga terbuka dan balkon depan',
        'Struktur beton bertulang & kusen aluminium anodized',
        'Plafon gypsum rangka hollow & pencahayaan downlight',
        'Dapur terpisah dengan area servis belakang',
        'Spesifikasi lengkap & harga resmi dikelola di Dashboard Admin',
      ],
      floorPlanImage: '/src/assets/images/house_type_aurora_1795026222839.jpg',
      imageUrl: '/src/assets/images/house_type_aurora_1795026222839.jpg',
      description:
        'Hunian dua lantai representatif dengan 3 kamar tidur, tata ruang efisien, serta privasi area istirahat di lantai atas.',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const houseUnits: HouseUnit[] = [
    {
      id: 'unit-a1',
      projectId: 'proj-1',
      houseTypeId: 'ht-1',
      blockCode: 'Blok A-01',
      landArea: 72,
      buildingArea: 45,
      price: 0,
      status: 'TERSEDIA',
      notes: 'Hadap Taman Utama',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'unit-a2',
      projectId: 'proj-1',
      houseTypeId: 'ht-1',
      blockCode: 'Blok A-02',
      landArea: 72,
      buildingArea: 45,
      price: 0,
      status: 'DIPESAN',
      notes: 'Proses Pengajuan KPR',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'unit-b1',
      projectId: 'proj-1',
      houseTypeId: 'ht-2',
      blockCode: 'Blok B-01',
      landArea: 90,
      buildingArea: 60,
      price: 0,
      status: 'TERSEDIA',
      notes: 'Boulevard Utama',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'unit-b2',
      projectId: 'proj-1',
      houseTypeId: 'ht-2',
      blockCode: 'Blok B-02',
      landArea: 96,
      buildingArea: 60,
      price: 0,
      status: 'TERSEDIA',
      notes: 'Hook / Kavling Sudut',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const customers: Customer[] = [
    {
      id: 'cust-1',
      userId: 'usr-cust-1',
      employeeId: 'emp-1',
      name: 'Adi Nugroho',
      nik: '6171011508920001',
      phone: '6281290001101',
      email: 'konsumen1@example.com',
      address: 'Jl. Ahmad Yani No. 14, Pontianak',
      occupation: 'Karyawan BUMN',
      monthlyIncome: 14500000,
      familyInfo: 'Menikah, 1 anak',
      leadSource: 'WEBSITE',
      interestedProductId: 'ht-1',
      leadStatus: 'PENGAJUAN',
      notes: 'Menunggu jadwal survei lokasi akhir pekan.',
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cust-2',
      userId: 'usr-cust-2',
      employeeId: 'emp-2',
      name: 'Siti Rahmawati',
      nik: '6171022405900002',
      phone: '6281290001102',
      email: 'konsumen2@example.com',
      address: 'Jl. Tanjungpura No. 45, Pontianak',
      occupation: 'Aparatur Sipil Negara',
      monthlyIncome: 11500000,
      familyInfo: 'Menikah',
      leadSource: 'WHATSAPP',
      interestedProductId: 'ht-2',
      leadStatus: 'TERTARIK',
      notes: 'Tertarik tipe 2 lantai untuk keluarga.',
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const leads: Lead[] = [
    {
      id: 'lead-1',
      employeeId: 'emp-1',
      projectId: 'proj-1',
      houseTypeId: 'ht-1',
      name: 'Adi Nugroho',
      phone: '6281290001101',
      email: 'konsumen1@example.com',
      message: 'Mohon info simulasi angsuran untuk Tipe Boulevard.',
      source: 'WEBSITE_PRODUK',
      status: 'PENGAJUAN',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'lead-2',
      employeeId: 'emp-2',
      projectId: 'proj-1',
      houseTypeId: 'ht-2',
      name: 'Siti Rahmawati',
      phone: '6281290001102',
      email: 'konsumen2@example.com',
      message: 'Ingin menjadwalkan kunjungan rumah contoh minggu ini.',
      source: 'WEBSITE_KONTAK',
      status: 'JADWAL_SURVEI',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const leadActivities: LeadActivity[] = [
    {
      id: 'lact-1',
      leadId: 'lead-1',
      employeeId: 'emp-1',
      employeeName: 'Rendra Pratama',
      note: 'Telah mengirimkan brosur digital dan mengarahkan ke pengajuan unit Blok A-02.',
      statusAfter: 'PENGAJUAN',
      createdAt: now,
    },
  ];

  const applications: Application[] = [
    {
      id: 'app-1',
      applicationNumber: 'HCK-2026-0001',
      customerId: 'cust-1',
      employeeId: 'emp-1',
      projectId: 'proj-1',
      houseTypeId: 'ht-1',
      houseUnitId: 'unit-a2',
      stage: 'VERIFIKASI_DOKUMEN',
      bankName: 'Bank Mitra KPR (Menunggu Pengajuan)',
      bankApprovalStatus: 'BELUM_DIAJUKAN',
      applicantName: 'Adi Nugroho',
      applicantPhone: '6281290001101',
      applicantEmail: 'konsumen1@example.com',
      occupation: 'Karyawan BUMN',
      monthlyIncome: 14500000,
      additionalNotes: 'Pengajuan KPR perdana.',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const applicationStatusHistories: ApplicationStatusHistory[] = [
    {
      id: 'hist-1',
      applicationId: 'app-1',
      stage: 'PENGAJUAN_DITERIMA',
      note: 'Formulir pengajuan awal diterima sistem.',
      changedByUserId: 'usr-cust-1',
      changedByName: 'Adi Nugroho',
      createdAt: now,
    },
    {
      id: 'hist-2',
      applicationId: 'app-1',
      stage: 'VERIFIKASI_DOKUMEN',
      note: 'Data dasar terverifikasi, menunggu kelengkapan dokumen KTP & Slip Gaji.',
      changedByUserId: 'usr-emp-1',
      changedByName: 'Rendra Pratama',
      createdAt: now,
    },
  ];

  const surveys: Survey[] = [
    {
      id: 'srv-1',
      applicationId: 'app-1',
      customerId: 'cust-1',
      employeeId: 'emp-1',
      scheduledAt: '2026-11-22 10:00',
      locationNote: 'Marketing Gallery Khatulistiwa Residence — Unit Blok A-02',
      status: 'DIJADWALKAN',
      resultNote: '',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const financialCategories: FinancialCategory[] = [
    { id: 'fcat-in-1', name: 'Pembayaran Konsumen', type: 'PEMASUKAN', description: 'Cicilan DP, pelunasan unit, atau pembayaran bertahap' },
    { id: 'fcat-in-2', name: 'Uang Tanda Jadi (Booking Fee)', type: 'PEMASUKAN', description: 'Penerimaan tanda jadi pemesanan unit' },
    { id: 'fcat-in-3', name: 'Pendapatan Lainnya', type: 'PEMASUKAN', description: 'Penerimaan resmi perusahaan lainnya' },
    { id: 'fcat-in-4', name: 'Uang Muka (DP)', type: 'PEMASUKAN', description: 'DP konsumen yang dicatat saat pengajuan KPR ke bank' },
    { id: 'fcat-in-5', name: 'Pelunasan Serah Terima', type: 'PEMASUKAN', description: 'Sisa harga rumah yang dianggap lunas saat serah terima (pencairan KPR / pelunasan)' },
    { id: 'fcat-out-1', name: 'Biaya Operasional', type: 'PENGELUARAN', description: 'Operasional kantor, utilitas, dan administrasi' },
    { id: 'fcat-out-2', name: 'Biaya Pemasaran', type: 'PENGELUARAN', description: 'Promosi digital, pameran, materi cetak' },
    { id: 'fcat-out-3', name: 'Gaji & Tunjangan', type: 'PENGELUARAN', description: 'Penggajian pegawai tetap dan staf lapangan' },
    { id: 'fcat-out-4', name: 'Pembayaran Komisi Marketing', type: 'PENGELUARAN', description: 'Realisasi pencairan komisi penjualan terverifikasi' },
    { id: 'fcat-out-5', name: 'Biaya Pembangunan & Infrastruktur', type: 'PENGELUARAN', description: 'Material konstruksi, kontraktor, pematangan lahan' },
  ];

  const chatConversations: ChatConversation[] = [
    {
      id: 'conv-1',
      customerId: 'cust-1',
      employeeId: 'emp-1',
      customerName: 'Adi Nugroho',
      employeeName: 'Rendra Pratama',
      lastMessageAt: now,
      lastMessagePreview: 'Selamat datang Pak Adi, silakan unggah dokumen KTP dan KK di menu Upload Dokumen.',
    },
  ];

  const chatMessages: ChatMessage[] = [
    {
      id: 'msg-1',
      conversationId: 'conv-1',
      senderUserId: 'usr-emp-1',
      senderName: 'Rendra Pratama',
      senderRole: 'PEGAWAI',
      message: 'Selamat datang Pak Adi, silakan unggah dokumen KTP dan KK di menu Upload Dokumen agar kami proses ke tahap survei.',
      isRead: false,
      createdAt: now,
    },
  ];

  const notifications: NotificationItem[] = [
    {
      id: 'notif-1',
      userId: 'usr-cust-1',
      title: 'Pengajuan Diterima',
      message: 'Nomor pengajuan HCK-2026-0001 telah dibuat dan ditangani oleh Rendra Pratama.',
      category: 'PENGAJUAN',
      isRead: false,
      link: '/konsumen/progres',
      createdAt: now,
    },
    {
      id: 'notif-2',
      userId: 'usr-cust-1',
      title: 'Jadwal Survei Lokasi',
      message: 'Survei unit Blok A-02 dijadwalkan pada 2026-11-22 pukul 10:00 WIB.',
      category: 'SURVEI',
      isRead: false,
      link: '/konsumen/progres',
      createdAt: now,
    },
  ];

  const news: NewsArticle[] = [
    {
      id: 'news-1',
      slug: 'pembangunan-infrastruktur-khatulistiwa-residence',
      title: 'Progres Pematangan Lahan & Infrastruktur Jalan Utama Khatulistiwa Residence',
      category: 'Progres Proyek',
      excerpt: 'Tahap awal pengerjaan infrastruktur drainase tertutup dan jalan lingkungan cor beton terus berjalan sesuai jadwal mutu.',
      content:
        'PT Handayani Citra Khatulistiwa berkomitmen menjaga standar kualitas konstruksi sejak tahap pematangan lahan. Seluruh saluran drainase dirancang tertutup untuk menjaga estetika kawasan sekaligus kelancaran aliran air saat musim hujan.',
      thumbnailUrl: '/src/assets/images/hero_residence_estate_1795026222003.jpg',
      published: true,
      publishedAt: '2026-11-10',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'news-2',
      slug: 'panduan-lengkap-pengajuan-kpr-pertama',
      title: 'Panduan Persiapan Dokumen Pengajuan KPR untuk Pembeli Rumah Pertama',
      category: 'Edukasi KPR',
      excerpt: 'Pelajari dokumen utama yang dibutuhkan agar proses verifikasi bank berjalan lebih cepat dan terstruktur.',
      content:
        'Mempersiapkan dokumen seperti KTP, Kartu Keluarga, NPWP, slip gaji 3 bulan terakhir, dan surat keterangan kerja sejak awal akan mempercepat verifikasi oleh tim marketing dan pihak perbankan mitra.',
      thumbnailUrl: '/src/assets/images/house_type_aurora_1795026222839.jpg',
      published: true,
      publishedAt: '2026-11-02',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const faqs: FaqItem[] = [
    {
      id: 'faq-1',
      question: 'Bagaimana cara membeli rumah di PT Handayani Citra Khatulistiwa?',
      answer:
        'Anda dapat memilih tipe rumah di halaman Produk, mengajukan minat atau menghubungi marketing untuk konsultasi, menjadwalkan survei lokasi, lalu memilih unit dan metode pembayaran (KPR atau tunai) melalui akun konsumen yang dibuatkan oleh tim kami.',
      category: 'Pembelian',
      order: 1,
    },
    {
      id: 'faq-2',
      question: 'Apa persyaratan pengajuan KPR?',
      answer:
        'Persyaratan standar meliputi fotokopi/scan KTP pemohon & pasangan (jika menikah), Kartu Keluarga, NPWP, slip gaji 3 bulan terakhir atau laporan usaha, serta surat keterangan kerja/usaha aktif.',
      category: 'KPR',
      order: 2,
    },
    {
      id: 'faq-3',
      question: 'Bagaimana proses survei lokasi?',
      answer:
        'Setelah Anda mengajukan minat atau mendaftarkan pengajuan unit, marketing penanggung jawab akan menjadwalkan kunjungan ke lokasi proyek agar Anda dapat meninjau kavling, lingkungan, dan progres pembangunan secara langsung.',
      category: 'Survei',
      order: 3,
    },
    {
      id: 'faq-4',
      question: 'Bagaimana cara mengunggah dokumen persyaratan?',
      answer:
        'Login ke Dashboard Konsumen menggunakan akun yang telah terdaftar, buka menu Upload Dokumen, pilih kategori dokumen (KTP, KK, NPWP, Slip Gaji, dsb.), lalu unggah file PDF/JPG/PNG maksimal 5 MB.',
      category: 'Dokumen',
      order: 4,
    },
    {
      id: 'faq-5',
      question: 'Bagaimana cara memeriksa progres pengajuan saya?',
      answer:
        'Masuk ke menu Progres Pengajuan pada Dashboard Konsumen atau gunakan halaman Cek Progres dengan akun konsumen Anda untuk melihat 8 tahapan verifikasi beserta tanggal pembaruannya.',
      category: 'Progres',
      order: 5,
    },
    {
      id: 'faq-6',
      question: 'Bagaimana cara menghubungi tim marketing resmi?',
      answer:
        'Anda dapat menggunakan tombol WhatsApp resmi pada halaman publik, formulir di halaman Kontak, atau fitur Chat Marketing internal di dalam Dashboard Konsumen.',
      category: 'Layanan',
      order: 6,
    },
  ];

  const jobVacancies: JobVacancy[] = [
    {
      id: 'job-1',
      title: 'Marketing Executive Properti',
      department: 'Pemasaran & Penjualan',
      location: 'Pontianak',
      employmentType: 'Penuh Waktu',
      description:
        'Bertanggung jawab atas akuisisi prospek, pendampingan survei konsumen, konsultasi skema KPR, dan pencapaian target penjualan proyek perumahan.',
      requirements: [
        'Pengalaman minimal 1 tahun di pemasaran properti / perbankan KPR diutamakan',
        'Komunikatif, jujur, dan berorientasi pada pelayanan konsumen',
        'Mampu mengoperasikan sistem CRM dan pelaporan penjualan digital',
      ],
      isOpen: true,
      createdAt: now,
    },
    {
      id: 'job-2',
      title: 'Staf Teknik Sipil & Pengawas Lapangan',
      department: 'Teknik & Konstruksi',
      location: 'Pontianak',
      employmentType: 'Penuh Waktu',
      description:
        'Mengawasi kualitas pekerjaan konstruksi unit rumah dan prasarana kawasan sesuai gambar kerja dan jadwal pelaksanaan.',
      requirements: [
        'Minimal D3/S1 Teknik Sipil atau Arsitektur',
        'Memahami RAB, gambar kerja, dan kontrol mutu konstruksi perumahan',
      ],
      isOpen: true,
      createdAt: now,
    },
  ];

  const websiteSettings: WebsiteSetting = {
    id: 'default',
    companyName: 'PT Handayani Citra Khatulistiwa',
    slogan: 'Membangun Hunian Bernilai, Mewujudkan Masa Depan Keluarga',
    logoMode: 'ICON_TEXT',
    logoUrl: '',
    primaryColor: '#142C4E',
    accentColor: '#C5A66A',
    heroTitle: 'Hunian Modern Terencana untuk Masa Depan Keluarga Anda',
    heroSubtitle:
      'PT Handayani Citra Khatulistiwa menghadirkan kawasan perumahan berarsitektur tropis kontemporer dengan proses pengajuan transparan dan pendampingan KPR profesional.',
    heroImage: '/src/assets/images/hero_residence_estate_1795026222003.jpg',
    aboutSummary:
      'PT Handayani Citra Khatulistiwa adalah perusahaan pengembang dan pemasar properti perumahan yang berfokus pada ketepatan mutu bangunan, tata lingkungan yang asri, serta tata kelola layanan konsumen berbasis sistem informasi yang akuntabel.',
    companyHistory:
      'Didirikan untuk menjawab kebutuhan hunian keluarga modern yang aman, legalitas jelas, dan bernilai investasi jangka panjang. Seluruh proses mulai dari pemetaan prospek, verifikasi dokumen, hingga serah terima unit dikelola secara terstruktur.',
    vision:
      'Menjadi pengembang perumahan terpercaya yang menghadirkan kawasan hunian berkualitas tinggi, berkelanjutan, dan transparan dalam setiap layanan.',
    mission: [
      'Menghadirkan desain hunian modern yang fungsional dan tahan lama.',
      'Menjaga kepastian legalitas dan keterbukaan progres pengajuan bagi setiap konsumen.',
      'Mengembangkan tata kelola proyek dan keuangan yang profesional serta akuntabel.',
    ],
    corporateValues: [
      'Integritas & Transparansi',
      'Mutu Konstruksi Terukur',
      'Layanan Konsumen Responsif',
      'Keberlanjutan Lingkungan',
    ],
    legalitySummary:
      '[Perlu Diisi Admin] Nomor Akta Pendirian, SK Kemenkumham, NIB, dan Sertifikat Perizinan Proyek dapat diperbarui langsung oleh Administrator melalui menu Pengaturan Website.',
    orgStructureNote:
      'Direksi Utama membawahi Divisi Pengembangan & Teknik, Divisi Pemasaran & CRM, serta Divisi Keuangan & Administrasi Legal.',
    managementTeam: [
      {
        name: '[Perlu Diisi Admin] Direktur Utama',
        role: 'Direktur Utama',
        bio: 'Memimpin arah strategis pengembangan kawasan dan tata kelola perusahaan.',
      },
      {
        name: '[Perlu Diisi Admin] Manajer Pemasaran',
        role: 'Kepala Divisi Pemasaran & KPR',
        bio: 'Mengelola tim marketing, kemitraan perbankan, dan kepuasan konsumen.',
      },
      {
        name: '[Perlu Diisi Admin] Manajer Teknik',
        role: 'Kepala Divisi Teknik & Konstruksi',
        bio: 'Memastikan standar mutu konstruksi, jadwal serah terima, dan prasarana kawasan.',
      },
    ],
    testimonials: [
      {
        id: 'testi-1',
        name: 'Adi Nugroho',
        unit: 'Calon Penghuni Blok A-02',
        quote:
          'Pendampingan tim marketing sangat jelas. Saya bisa memantau status verifikasi dokumen dan jadwal survei langsung dari portal konsumen tanpa harus bolak-balik bertanya.',
      },
      {
        id: 'testi-2',
        name: 'Siti Rahmawati',
        unit: 'Pemohon Tipe Aurora',
        quote:
          'Lingkungan kawasan tertata rapi dengan akses jalan lebar. Penjelasan mengenai persyaratan KPR dan rincian biaya disampaikan secara transparan sejak awal.',
      },
    ],
    officeAddress: 'Jl. Khatulistiwa Raya No. 88, Pontianak (Alamat Kantor Resmi Dapat Diubah Admin)',
    whatsappNumber: process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '628110000000',
    email: 'info@handayanicitra.co.id',
    instagramUrl: 'https://instagram.com',
    facebookUrl: 'https://facebook.com',
    linkedinUrl: 'https://linkedin.com',
    footerNote: '© 2026 PT Handayani Citra Khatulistiwa. Seluruh hak cipta dilindungi undang-undang.',
    dashboardButtonLabel: 'Dashboard',
    loginButtonLabel: 'Login',
    footerNavigationTitle: 'Navigasi',
    footerServicesTitle: 'Layanan Konsumen',
    footerWhatsappLabel: 'WhatsApp Marketing',
    publicNavigation: DEFAULT_PUBLIC_NAVIGATION.map((item) => ({ ...item })),
    homeContent: {
      ...DEFAULT_HOME_CONTENT,
      featureCards: DEFAULT_HOME_CONTENT.featureCards.map((item) => ({ ...item })),
    },
    profileContent: { ...DEFAULT_PROFILE_CONTENT },
    updatedAt: now,
  };

  return {
    roles,
    users,
    employees,
    attendanceRecords: [],
    customers,
    projects,
    houseTypes,
    houseUnits,
    leads,
    leadActivities,
    applications,
    applicationStatusHistories,
    documents: [],
    surveys,
    sales: [],
    commissions: [],
    commissionPayments: [],
    financialCategories,
    financialTransactions: [],
    financeRequests: [],
    salesTargets: [],
    chatConversations,
    chatMessages,
    notifications,
    news,
    faqs,
    jobVacancies,
    jobApplications: [],
    websiteSettings,
    auditLogs: [],
  };
}

/** Sumber impor awal: data/db.json lama bila ada (dan valid), selain itu seed awal. Tidak pernah menulis file. */
function loadLegacyImportSource(): DatabaseState {
  if (!fs.existsSync(LEGACY_DB_FILE)) return createInitialSeed();
  const raw = fs.readFileSync(LEGACY_DB_FILE, 'utf8');
  try {
    const parsed = JSON.parse(raw) as DatabaseState;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.users)) throw new Error('struktur database tidak dikenali');
    return {
      ...parsed,
      attendanceRecords: Array.isArray(parsed.attendanceRecords) ? parsed.attendanceRecords : [],
      financeRequests: Array.isArray(parsed.financeRequests) ? parsed.financeRequests : [],
      salesTargets: Array.isArray(parsed.salesTargets) ? parsed.salesTargets : [],
    };
  } catch (error) {
    // JANGAN mengisi database baru dengan seed kosong bila ekspor lama rusak: hentikan agar operator memulihkan.
    throw new Error(
      `data/db.json tidak dapat dibaca untuk impor awal (${error instanceof Error ? error.message : 'format tidak valid'}). ` +
      'Pulihkan file dari backup atau hapus file tersebut untuk memulai dari seed.'
    );
  }
}

/**
 * Penyimpanan data aplikasi: PostgreSQL (Neon via DATABASE_URL) atau PGlite lokal (data/pgdata).
 * Semua baca/tulis langsung ke SQL — tidak ada state memori, cache, atau file db.json yang ditulis.
 */
class SqlStore {
  private adapter: NeonPostgresAdapter | null = null;
  private opening: Promise<NeonPostgresAdapter> | null = null;
  /** PGlite hanya punya satu koneksi → operasi diserialkan. PostgreSQL (pool) tidak perlu mutex. */
  private mutex: AsyncMutex | null = null;
  /** true = database di memori (test / belum init), bukan penyimpanan persisten. */
  private ephemeral = false;

  /** Dipanggil server.ts saat startup: buka database terkonfigurasi + impor awal bila kosong. */
  async init(): Promise<void> {
    if (this.adapter) return;
    const dbConfig = getDatabaseConfig();
    const databaseUrl = dbConfig.configured ? process.env.DATABASE_URL : undefined;
    const database = await openConfiguredDatabase({
      databaseUrl,
      poolConfig: databaseUrl ? () => buildNeonPoolConfig(databaseUrl, dbConfig) : undefined,
      pgliteDir: PGLITE_DIR,
    });
    await this.attach(new NeonPostgresAdapter(database), false);
    if (process.env.NODE_ENV === 'production') await this.rotateProductionSeedPasswords();
    await this.warnAboutDefaultSeedPasswords();
  }

  /** Audit SEC-015: peringatan keras bila akun seed masih memakai password bawaan development (tertulis di source). */
  private async warnAboutDefaultSeedPasswords(): Promise<void> {
    try {
      const seeds = [
        { ids: ['usr-admin-1', 'usr-admin-owner'], password: DEV_SEED_PASSWORDS.admin, env: 'SEED_ADMIN_PASSWORD' },
        { ids: ['usr-emp-1', 'usr-emp-2'], password: DEV_SEED_PASSWORDS.employee, env: 'SEED_EMPLOYEE_PASSWORD' },
        { ids: ['usr-cust-1', 'usr-cust-2'], password: DEV_SEED_PASSWORDS.customer, env: 'SEED_CUSTOMER_PASSWORD' },
      ];
      const flagged: string[] = [];
      for (const seed of seeds) {
        const rows = await this.withSql(async ({ db }) => (await db.query<{ id: string; password_hash: string | null; is_active: boolean }>(
          'SELECT id, password_hash, is_active FROM hck_users WHERE id = ANY($1::text[])', [seed.ids]
        )).rows);
        for (const row of rows) {
          if (row.is_active && row.password_hash && verifyPassword(seed.password, row.password_hash)) flagged.push(`${row.id} (ganti password atau set ${seed.env})`);
        }
      }
      if (flagged.length > 0) {
        console.error(`[Security] PERINGATAN: akun berikut masih memakai password bawaan development yang tertulis di source: ${flagged.join(', ')}. Segera ganti password atau nonaktifkan akun tersebut.`);
      }
    } catch (error) {
      console.error('[Security] Gagal memeriksa password bawaan akun seed:', error instanceof Error ? error.message : error);
    }
  }

  private async attach(adapter: NeonPostgresAdapter, ephemeral: boolean): Promise<NeonPostgresAdapter> {
    // Database sementara (test) selalu diisi seed bawaan yang tetap — TIDAK bergantung pada data/db.json milik
    // aplikasi, yang bisa diganti kapan saja (mis. saat data dimulai ulang untuk pemakaian sungguhan).
    const imported = await adapter.initialize(ephemeral ? createInitialSeed : loadLegacyImportSource);
    if (imported && !ephemeral) console.log('[Store] Database kosong diisi dari data/db.json (impor awal satu kali).');
    this.adapter = adapter;
    this.ephemeral = ephemeral;
    this.mutex = adapter.driver === 'pglite' ? new AsyncMutex() : null;
    return adapter;
  }

  /**
   * Tanpa init() (test), dipakai PGlite di memori yang diisi seed bawaan (createInitialSeed) — terisolasi
   * dari database pengembangan maupun produksi dan dari isi data/db.json.
   */
  private async ensureAdapter(): Promise<NeonPostgresAdapter> {
    if (this.adapter) return this.adapter;
    this.opening ??= (async () => this.attach(new NeonPostgresAdapter(await createPgliteDatabase()), true))();
    return this.opening;
  }

  /** Jalankan operasi SQL. Jangan memanggil withSql di dalam withSql (PGlite diserialkan). */
  async withSql<T>(fn: (ctx: SqlContext) => Promise<T>): Promise<T> {
    const adapter = await this.ensureAdapter();
    const ctx: SqlContext = {
      db: adapter.database,
      transaction: (work) => adapter.database.transaction(work),
    };
    return this.mutex ? this.mutex.run(() => fn(ctx)) : fn(ctx);
  }

  /** Riwayat audit lengkap dengan paginasi (terbaru dulu). */
  async queryAuditLogs(params: { before?: string; limit: number }): Promise<AuditLog[]> {
    const limit = Math.min(Math.max(1, Math.floor(params.limit)), 500);
    return this.withSql(() => this.adapter!.queryAuditLogs({ before: params.before, limit }));
  }

  /** Ganti seluruh isi data secara atomik (pemulihan backup penuh dan isolasi test). */
  async replaceAllData(state: DatabaseState): Promise<void> {
    await this.withSql(() => this.adapter!.replaceAll(state));
  }

  /**
   * Produksi: akun seed yang MASIH memakai password default development dirotasi ke env SEED_*_PASSWORD.
   * Password yang sudah diganti pengguna tidak pernah ditimpa.
   */
  private async rotateProductionSeedPasswords(): Promise<void> {
    const mappings = [
      { envName: 'SEED_ADMIN_PASSWORD', userIds: ['usr-admin-1', 'usr-admin-owner'], developmentPassword: DEV_SEED_PASSWORDS.admin },
      { envName: 'SEED_EMPLOYEE_PASSWORD', userIds: ['usr-emp-1', 'usr-emp-2'], developmentPassword: DEV_SEED_PASSWORDS.employee },
      { envName: 'SEED_CUSTOMER_PASSWORD', userIds: ['usr-cust-1', 'usr-cust-2'], developmentPassword: DEV_SEED_PASSWORDS.customer },
    ] as const;
    for (const mapping of mappings) {
      const password = process.env[mapping.envName]?.trim();
      if (!password) continue;
      if (password.length < 12) throw new Error(`${mapping.envName} wajib diset minimal 12 karakter saat mode production.`);
      await this.withSql(async ({ db }) => {
        const { rows } = await db.query<{ id: string; password_hash: string | null }>(
          'SELECT id, password_hash FROM hck_users WHERE id = ANY($1::text[])',
          [[...mapping.userIds]]
        );
        for (const row of rows) {
          const stillDefault = !row.password_hash || verifyPassword(mapping.developmentPassword, row.password_hash);
          if (stillDefault) {
            await db.query('UPDATE hck_users SET password_hash = $2, updated_at = $3 WHERE id = $1', [row.id, hashPassword(password), new Date().toISOString()]);
          }
        }
      });
    }
  }

  /** Driver aktif (untuk log startup & diagnostik). */
  get driverName(): DatabaseDriverName | 'memory' {
    if (!this.adapter) return 'memory';
    return this.ephemeral ? 'memory' : this.adapter.driver;
  }

  /** Dipanggil saat shutdown. */
  async flush(): Promise<void> {
    const adapter = this.adapter;
    this.adapter = null;
    this.opening = null;
    if (adapter) await adapter.close();
  }
}

export const dbStore = new SqlStore();

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}
