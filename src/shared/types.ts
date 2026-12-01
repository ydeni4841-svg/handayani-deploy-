export type RoleName = 'ADMIN' | 'PEGAWAI' | 'KONSUMEN';

export type LeadStatus =
  | 'LEAD_BARU'
  | 'SUDAH_DIHUBUNGI'
  | 'TERTARIK'
  | 'JADWAL_SURVEI'
  | 'NEGOSIASI'
  | 'PENGAJUAN'
  | 'BERHASIL_CLOSING'
  | 'TIDAK_BERHASIL';

export type ApplicationStage =
  | 'PENGAJUAN_DITERIMA'
  | 'PENGAJUAN_DITOLAK'
  | 'MENUNGGU_SLIK_OJK'
  | 'SLIK_LOLOS'
  | 'SLIK_TIDAK_LOLOS'
  | 'VERIFIKASI_DATA'
  | 'VERIFIKASI_DOKUMEN'
  | 'PROSES_SURVEI'
  | 'PENGAJUAN_KE_BANK'
  | 'ANALISIS_BANK'
  | 'MENUNGGU_PERSETUJUAN'
  | 'SP3K'
  | 'AKAD'
  | 'SERAH_TERIMA'
  | 'DIBATALKAN';

/** DITOLAK = absen manual (tanpa verifikasi wajah) yang ditolak Admin → dianggap tidak masuk. */
export type AttendanceStatus = 'HADIR' | 'IZIN' | 'SAKIT' | 'TERLAMBAT' | 'DITOLAK';
export type AttendanceVerificationMethod = 'WAJAH' | 'MANUAL' | 'TANPA_WAJAH';
export type AttendanceReviewStatus = 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';

/** Detail verifikasi absen masuk/pulang (wajah, GPS, IP). `photoStorageKey` tidak pernah dikirim ke klien. */
export interface AttendanceVerification {
  method: AttendanceVerificationMethod;
  photoStorageKey?: string;
  /** Hanya di respons API: ada foto yang bisa dibuka. */
  hasPhoto?: boolean;
  photoSizeBytes?: number;
  /** Foto sudah dihapus otomatis (tanggal 1 tiap bulan pukul 00:01 WIB). */
  photoPurgedAt?: string;
  matchScore?: number;
  liveScore?: number;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  distanceMeters?: number;
  ipAddress?: string;
  /** Alasan pegawai saat absen manual (wajah gagal dikenali / belum terdaftar). */
  manualReason?: string;
  review?: { status: AttendanceReviewStatus; decidedByName?: string; decidedAt?: string; reason?: string };
}

export interface AttendanceConfig {
  faceRequired: boolean;
  gpsRequired: boolean;
  officeLatitude: number | null;
  officeLongitude: number | null;
  radiusMeters: number;
  maxAccuracyMeters: number;
  ipRequired: boolean;
  allowedIps: string[];
  updatedAt?: string;
  updatedByName?: string;
}

export type FaceEnrollmentStatus = 'MENUNGGU' | 'AKTIF' | 'DITOLAK' | 'DIGANTI';
export interface FaceEnrollmentSummary {
  id: string;
  employeeId: string;
  userId: string;
  employeeName?: string;
  employeePosition?: string;
  status: FaceEnrollmentStatus;
  photoCount: number;
  liveScore?: number;
  duplicateEmployeeId?: string;
  duplicateEmployeeName?: string;
  duplicateScore?: number;
  consentAt: string;
  decidedByName?: string;
  decidedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}
export type UnitStatus = 'TERSEDIA' | 'DIPESAN' | 'TERJUAL';
export type CustomerEmploymentType = 'KARYAWAN_PNS' | 'WIRASWASTA';
export type CustomerMaritalStatus = 'MENIKAH' | 'BELUM_MENIKAH_CERAI';
export type DocumentCategory =
  | 'KTP'
  | 'KK'
  | 'NPWP'
  | 'SLIP_GAJI'
  | 'SURAT_KERJA'
  | 'REKENING_KORAN'
  | 'BUKU_NIKAH'
  | 'KTP_PASANGAN'
  | 'NIB'
  | 'PEMBUKUAN_KEUANGAN'
  | 'DOKUMEN_USAHA'
  | 'PENDUKUNG';
export type DocumentStatus = 'MENUNGGU_VERIFIKASI' | 'TERVERIFIKASI' | 'PERLU_REVISI';
export type CommissionStatus = 'MENUNGGU_VERIFIKASI' | 'DISETUJUI' | 'DIBAYARKAN' | 'DIBATALKAN';
export type TransactionType = 'PEMASUKAN' | 'PENGELUARAN';
export type TransactionVerification = 'MENUNGGU' | 'TERVERIFIKASI' | 'DITOLAK';

export interface RolePermission {
  id: RoleName;
  label: string;
  permissions: string[];
}

export interface UserAccount {
  id: string;
  username: string;
  email: string;
  name: string;
  nickname?: string;
  whatsappNumber?: string;
  tiktokUrl?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  role: RoleName;
  isActive: boolean;
  firebaseUid?: string;
  profilePhotoStorageKey?: string;
  profilePhotoUrl?: string | null;
  passwordHash?: string;
  /** Sesi yang diterbitkan sebelum waktu ini dicabut (ganti/reset password). */
  sessionsValidAfter?: string;
  /** false = email belum diverifikasi (pendaftaran mandiri). Kosong/true = terverifikasi (akun lama, dibuat Admin, Google). */
  emailVerified?: boolean;
  /** Email baru yang menunggu verifikasi kode; email lama tetap berlaku sampai diverifikasi. */
  pendingEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Employee {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  position: string;
  targetMonthlyUnits: number;
  targetMonthlyRevenue: number;
  commissionRatePercent: number;
  isActive: boolean;
  /** Hak akses khusus pegawai; bila kosong mengikuti hak akses default role PEGAWAI. */
  permissions?: string[];
  createdAt: string;
  updatedAt: string;
}

/** Target penjualan bulanan (jumlah unit) seorang pegawai. id = `st-<employeeId>-<period>` (satu per bulan). */
export interface SalesTarget {
  id: string;
  employeeId: string;
  /** Bulan target, format YYYY-MM. */
  period: string;
  targetUnits: number;
  updatedByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeAttendance {
  id: string;
  employeeId: string;
  date: string;
  status: AttendanceStatus;
  markedAt: string;
  explanation?: string;
  proofStorageKey?: string;
  proofOriginalName?: string;
  proofMimeType?: string;
  proofSizeBytes?: number;
  checkInAt?: string;
  checkOutAt?: string;
  checkInVerification?: AttendanceVerification;
  checkOutVerification?: AttendanceVerification;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  userId?: string;
  employeeId: string;
  name: string;
  nik: string;
  phone: string;
  email: string;
  address: string;
  occupation: string;
  employmentType?: CustomerEmploymentType;
  maritalStatus?: CustomerMaritalStatus;
  monthlyIncome: number;
  familyInfo: string;
  leadSource: string;
  interestedProductId?: string;
  leadStatus: LeadStatus;
  notes: string;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  address: string;
  city: string;
  latitude: number;
  longitude: number;
  accessDirections: string;
  nearbyFacilities: string[];
  facilities: string[];
  legalityNote: string;
  heroImage: string;
  galleryImages: string[];
  status: 'AKTIF' | 'SEGERA_HADIR' | 'SELESAI';
  createdAt: string;
  updatedAt: string;
}

export interface HouseType {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  price: number;
  priceNote: string;
  landArea: number;
  buildingArea: number;
  bedrooms: number;
  bathrooms: number;
  carport: number;
  floors: number;
  specifications: string[];
  floorPlanImage: string;
  imageUrl: string;
  description: string;
  /** Lokasi rumah yang ditampilkan di halaman produk publik. */
  location?: string;
  /** Label tipe, mis. "45/72". */
  typeLabel?: string;
  /** Estimasi cicilan per bulan untuk tenor 10, 15, dan 20 tahun (IDR). */
  installment10?: number;
  installment15?: number;
  installment20?: number;
  createdAt: string;
  updatedAt: string;
}

export interface HouseUnit {
  id: string;
  projectId: string;
  houseTypeId: string;
  blockCode: string;
  landArea: number;
  buildingArea: number;
  price: number;
  status: UnitStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Lead {
  id: string;
  employeeId?: string;
  projectId?: string;
  houseTypeId?: string;
  name: string;
  phone: string;
  email: string;
  message: string;
  source: string;
  status: LeadStatus;
  createdAt: string;
  updatedAt: string;
}

export interface LeadActivity {
  id: string;
  leadId: string;
  employeeId: string;
  employeeName: string;
  note: string;
  statusAfter: LeadStatus;
  createdAt: string;
}

export interface Application {
  id: string;
  /** Dihitung server (tidak disimpan): status konfirmasi DP oleh manajemen keuangan. */
  downPaymentStatus?: import('./domain').DownPaymentStatus;
  applicationNumber: string;
  customerId: string;
  employeeId: string;
  projectId: string;
  houseTypeId: string;
  houseUnitId?: string;
  stage: ApplicationStage;
  submissionSource?: 'KONSUMEN' | 'PEGAWAI' | 'ADMIN';
  createdByUserId?: string;
  createdRole?: RoleName;
  cancelledByUserId?: string;
  cancelledByName?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  reviewNote?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
  slikOutcomeNote?: string;
  slikReviewedByUserId?: string;
  slikReviewedAt?: string;
  documentsSubmittedByUserId?: string;
  documentsSubmittedAt?: string;
  documentsSnapshot?: DocumentSubmissionSnapshotItem[];
  bankName?: string;
  sp3kDate?: string;
  sp3kNote?: string;
  akadDate?: string;
  akadNote?: string;
  bankApprovalStatus: 'BELUM_DIAJUKAN' | 'DALAM_PROSES' | 'DISETUJUI' | 'DITOLAK';
  applicantName: string;
  applicantPhone: string;
  applicantEmail: string;
  occupation: string;
  monthlyIncome: number;
  additionalNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentSubmissionSnapshotItem {
  documentId: string;
  category: DocumentCategory;
  revisionNumber: number;
  status: DocumentStatus;
  originalName: string;
}

export interface ApplicationStatusHistory {
  id: string;
  applicationId: string;
  stage: ApplicationStage;
  note: string;
  changedByUserId: string;
  changedByName: string;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  applicationId: string;
  customerId: string;
  uploadedByUserId: string;
  category: DocumentCategory;
  description?: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  status: DocumentStatus;
  reviewNote: string;
  verifiedByUserId?: string;
  verifiedByName?: string;
  verifiedAt?: string;
  revisionNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface Survey {
  id: string;
  applicationId?: string;
  customerId: string;
  employeeId: string;
  scheduledAt: string;
  locationNote: string;
  customerNote?: string;
  recommendedAt?: string;
  recommendedLocationNote?: string;
  recommendationNote?: string;
  decisionNote?: string;
  status:
    | 'MENUNGGU_PEGAWAI'
    | 'MENUNGGU_KONSUMEN'
    | 'DIJADWALKAN'
    | 'SELESAI'
    | 'DIBATALKAN';
  resultNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface Sale {
  id: string;
  saleNumber: string;
  applicationId?: string;
  customerId: string;
  employeeId: string;
  projectId: string;
  houseTypeId: string;
  houseUnitId: string;
  dealPrice: number;
  bookingFeePaid: number;
  paymentMethod: 'KPR' | 'CASH_KERAS' | 'CASH_BERTAHAP';
  status: 'PROSES_AKAD' | 'SELESAI' | 'DIBATALKAN';
  verifiedByAdmin: boolean;
  saleDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface Commission {
  id: string;
  saleId: string;
  /** Pengajuan (konsumen sudah akad) yang menjadi dasar komisi. */
  applicationId?: string;
  employeeId: string;
  ruleType: 'PERSENTASE' | 'NOMINAL';
  ruleValue: number;
  amount: number;
  status: CommissionStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CommissionPayment {
  id: string;
  commissionId: string;
  employeeId: string;
  amountPaid: number;
  paymentDate: string;
  referenceNumber: string;
  verifiedByUserId: string;
  /** Berkas bukti pembayaran (privat). */
  proofStorageKey?: string;
  proofOriginalName?: string;
  proofMimeType?: string;
  createdAt: string;
}

export interface FinancialCategory {
  id: string;
  name: string;
  type: TransactionType;
  description: string;
}

/** Termin pembayaran pengajuan keuangan pegawai. */
export type FinanceRequestTop = 'CASH' | 'KREDIT';
/**
 * MENUNGGU → DITOLAK | DISETUJUI.
 * CASH: DISETUJUI (menunggu pencairan) → DICAIRKAN (pengeluaran tercatat).
 * KREDIT: DISETUJUI (hutang) → LUNAS (hutang dibayar, pengeluaran tercatat).
 */
export type FinanceRequestStatus = 'MENUNGGU' | 'DITOLAK' | 'DISETUJUI' | 'DICAIRKAN' | 'LUNAS';

export interface FinanceRequest {
  id: string;
  requestNumber: string;
  requesterUserId: string;
  requesterEmployeeId?: string;
  requesterName: string;
  requesterPosition: string;
  /** Tanggal submit (YYYY-MM-DD, zona Asia/Jakarta). */
  requestDate: string;
  amount: number;
  categoryId: string;
  categoryName: string;
  description: string;
  top: FinanceRequestTop;
  documentStorageKey: string;
  documentOriginalName: string;
  documentMimeType: string;
  status: FinanceRequestStatus;
  decidedByUserId?: string;
  decidedByName?: string;
  decidedAt?: string;
  rejectionReason?: string;
  settlementDate?: string;
  settlementProofStorageKey?: string;
  settlementProofOriginalName?: string;
  settlementProofMimeType?: string;
  settledByUserId?: string;
  settledByName?: string;
  settledAt?: string;
  /** Transaksi PENGELUARAN yang dibuat saat dicairkan / dilunasi. */
  transactionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FinancialTransaction {
  id: string;
  categoryId: string;
  categoryName: string;
  type: TransactionType;
  amount: number;
  transactionDate: string;
  description: string;
  saleId?: string;
  attachmentRef?: string;
  /** Berkas bukti (privat), mis. bukti DP dari form pengajuan KPR. */
  proofStorageKey?: string;
  proofOriginalName?: string;
  proofMimeType?: string;
  verificationStatus: TransactionVerification;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatConversation {
  id: string;
  customerId: string;
  employeeId: string;
  customerName: string;
  employeeName: string;
  customerPhotoUrl?: string | null;
  employeePhotoUrl?: string | null;
  lastMessageAt: string;
  lastMessagePreview: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderName: string;
  senderRole: RoleName;
  senderPhotoUrl?: string | null;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  category: 'PENGAJUAN' | 'DOKUMEN' | 'SURVEI' | 'CHAT' | 'SISTEM' | 'KEUANGAN' | 'KEAMANAN';
  isRead: boolean;
  link?: string;
  createdAt: string;
}

export interface NewsArticle {
  id: string;
  slug: string;
  title: string;
  category: string;
  excerpt: string;
  content: string;
  thumbnailUrl: string;
  published: boolean;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
  order: number;
}

export interface JobVacancy {
  id: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  description: string;
  requirements: string[];
  isOpen: boolean;
  createdAt: string;
}

export interface JobApplication {
  id: string;
  vacancyId: string;
  vacancyTitle: string;
  applicantName: string;
  email: string;
  phone: string;
  coverLetter: string;
  cvOriginalName: string;
  cvStorageKey: string;
  status: 'BARU' | 'DITINJAU' | 'WAWANCARA' | 'DITERIMA' | 'DITOLAK';
  createdAt: string;
}

export interface WebsiteSetting {
  id: string;
  companyName: string;
  slogan: string;
  logoMode: 'ICON_TEXT' | 'CUSTOM_URL';
  logoUrl?: string;
  primaryColor: string;
  accentColor: string;
  heroTitle: string;
  heroSubtitle: string;
  heroImage: string;
  aboutSummary: string;
  companyHistory: string;
  vision: string;
  mission: string[];
  corporateValues: string[];
  legalitySummary: string;
  orgStructureNote: string;
  managementTeam: { name: string; role: string; bio: string }[];
  testimonials: { id: string; name: string; unit: string; quote: string }[];
  officeAddress: string;
  whatsappNumber: string;
  email: string;
  instagramUrl: string;
  facebookUrl: string;
  linkedinUrl: string;
  footerNote: string;
  dashboardButtonLabel?: string;
  loginButtonLabel?: string;
  footerNavigationTitle?: string;
  footerServicesTitle?: string;
  footerWhatsappLabel?: string;
  publicNavigation?: PublicNavigationItem[];
  homeContent?: HomePageContent;
  profileContent?: ProfilePageContent;
  updatedAt: string;
}

export interface PublicNavigationItem {
  id: string;
  label: string;
  href: string;
  visible: boolean;
}

export interface HomePageContent {
  heroProductsLabel: string;
  heroContactLabel: string;
  aboutEyebrow: string;
  aboutTitle: string;
  aboutProfileLabel: string;
  featureCards: { title: string; description: string }[];
  projectsEyebrow: string;
  allTypesLabel: string;
  projectDetailLabel: string;
  facilitiesImage: string;
  facilitiesEyebrow: string;
  facilitiesTitle: string;
  mapButtonLabel: string;
  testimonialsEyebrow: string;
  testimonialsTitle: string;
  newsEyebrow: string;
  newsTitle: string;
  allNewsLabel: string;
  articleLinkLabel: string;
  ctaTitle: string;
  ctaDescription: string;
  consultationLabel: string;
  whatsappLabel: string;
}

export interface ProfilePageContent {
  eyebrow: string;
  imageUrl: string;
  visionTitle: string;
  missionTitle: string;
  valuesTitle: string;
  legalityTitle: string;
  organizationTitle: string;
  managementTitle: string;
}

export interface AuditLog {
  id: string;
  actorUserId: string;
  actorName: string;
  actorRole: RoleName | 'PUBLIC';
  action: string;
  entity: string;
  entityId: string;
  ipAddress: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  createdAt: string;
}
