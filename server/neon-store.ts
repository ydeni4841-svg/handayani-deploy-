import type { PoolConfig } from 'pg';
import type { SqlDatabase, SqlExecutor } from './db/sql.ts';
import type { DatabaseState } from './store.ts';
import type { NeonDatabaseConfig } from './database.ts';
import type {
  Application,
  ApplicationStatusHistory,
  AuditLog,
  ChatConversation,
  ChatMessage,
  Commission,
  CommissionPayment,
  Customer,
  DocumentRecord,
  Employee,
  EmployeeAttendance,
  FaqItem,
  FinancialCategory,
  FinancialTransaction,
  HouseType,
  HouseUnit,
  JobApplication,
  JobVacancy,
  Lead,
  LeadActivity,
  NewsArticle,
  NotificationItem,
  FinanceRequest,
  SalesTarget,
  Project,
  RolePermission,
  Sale,
  Survey,
  UserAccount,
  WebsiteSetting,
} from '../src/shared/types.ts';

export const NEON_TABLES = [
  'hck_roles',
  'hck_users',
  'hck_employees',
  'hck_customers',
  'hck_projects',
  'hck_house_types',
  'hck_house_units',
  'hck_leads',
  'hck_lead_activities',
  'hck_applications',
  'hck_application_histories',
  'hck_documents',
  'hck_surveys',
  'hck_sales',
  'hck_commissions',
  'hck_commission_payments',
  'hck_financial_categories',
  'hck_financial_transactions',
  'hck_chat_conversations',
  'hck_chat_messages',
  'hck_notifications',
  'hck_news',
  'hck_faqs',
  'hck_job_vacancies',
  'hck_job_applications',
  'hck_employee_attendance',
  'hck_finance_requests',
  'hck_sales_targets',
  'hck_website_settings',
  'hck_audit_logs',
] as const;

export const NEON_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS hck_roles (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS hck_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  nickname TEXT,
  whatsapp_number TEXT,
  tiktok_url TEXT,
  instagram_url TEXT,
  facebook_url TEXT,
  role TEXT NOT NULL,
  password_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  firebase_uid TEXT,
  profile_photo_storage_key TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS profile_photo_storage_key TEXT;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS nickname TEXT;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS tiktok_url TEXT;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS instagram_url TEXT;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS facebook_url TEXT;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ;
-- Verifikasi email (DEFAULT TRUE: akun yang sudah ada dianggap terverifikasi; pendaftaran mandiri baru = false).
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE hck_users ADD COLUMN IF NOT EXISTS pending_email TEXT;
-- Username/email unik tanpa membedakan huruf besar-kecil. Bila data lama sudah memiliki duplikat,
-- indeks dilewati dengan peringatan (startup tidak gagal) dan aplikasi tetap memeriksa duplikat.
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS hck_users_username_lower_uq ON hck_users (lower(username));
  CREATE UNIQUE INDEX IF NOT EXISTS hck_users_email_lower_uq ON hck_users (lower(email));
EXCEPTION WHEN unique_violation THEN
  RAISE WARNING 'Indeks unik lower(username/email) dilewati: data lama memiliki duplikat.';
END $$;

CREATE TABLE IF NOT EXISTS hck_employees (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  position TEXT NOT NULL,
  target_monthly_units INTEGER NOT NULL DEFAULT 0,
  target_monthly_revenue NUMERIC NOT NULL DEFAULT 0,
  commission_rate_percent NUMERIC NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE hck_employees ADD COLUMN IF NOT EXISTS permissions JSONB;

CREATE TABLE IF NOT EXISTS hck_customers (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  employee_id TEXT NOT NULL,
  name TEXT NOT NULL,
  nik TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL,
  occupation TEXT NOT NULL,
  monthly_income NUMERIC NOT NULL DEFAULT 0,
  family_info TEXT NOT NULL,
  lead_source TEXT NOT NULL,
  interested_product_id TEXT,
  lead_status TEXT NOT NULL,
  notes TEXT NOT NULL,
  deleted_at TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_customers ADD COLUMN IF NOT EXISTS employment_type TEXT;
ALTER TABLE hck_customers ADD COLUMN IF NOT EXISTS marital_status TEXT;

CREATE TABLE IF NOT EXISTS hck_projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL,
  description TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  access_directions TEXT NOT NULL,
  nearby_facilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  facilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  legality_note TEXT NOT NULL,
  hero_image TEXT NOT NULL,
  gallery_images JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_house_types (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  price NUMERIC NOT NULL DEFAULT 0,
  price_note TEXT NOT NULL,
  land_area INTEGER NOT NULL,
  building_area INTEGER NOT NULL,
  bedrooms INTEGER NOT NULL,
  bathrooms INTEGER NOT NULL,
  carport INTEGER NOT NULL,
  floors INTEGER NOT NULL,
  specifications JSONB NOT NULL DEFAULT '[]'::jsonb,
  floor_plan_image TEXT NOT NULL,
  image_url TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_house_types ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_house_types ADD COLUMN IF NOT EXISTS type_label TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_house_types ADD COLUMN IF NOT EXISTS installment_10 NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE hck_house_types ADD COLUMN IF NOT EXISTS installment_15 NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE hck_house_types ADD COLUMN IF NOT EXISTS installment_20 NUMERIC NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS hck_house_units (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  house_type_id TEXT NOT NULL,
  block_code TEXT NOT NULL,
  land_area INTEGER NOT NULL,
  building_area INTEGER NOT NULL,
  price NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_leads (
  id TEXT PRIMARY KEY,
  employee_id TEXT,
  project_id TEXT,
  house_type_id TEXT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_lead_activities (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  note TEXT NOT NULL,
  status_after TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_applications (
  id TEXT PRIMARY KEY,
  application_number TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  house_type_id TEXT NOT NULL,
  house_unit_id TEXT,
  stage TEXT NOT NULL,
  created_by_user_id TEXT,
  created_role TEXT,
  cancelled_by_user_id TEXT,
  cancelled_by_name TEXT,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT NOT NULL DEFAULT '',
  bank_name TEXT,
  bank_approval_status TEXT NOT NULL,
  applicant_name TEXT NOT NULL,
  applicant_phone TEXT NOT NULL,
  applicant_email TEXT NOT NULL,
  occupation TEXT NOT NULL,
  monthly_income NUMERIC NOT NULL DEFAULT 0,
  additional_notes TEXT NOT NULL,
  submission_source TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by_user_id TEXT,
  reviewed_at TIMESTAMPTZ,
  slik_outcome_note TEXT NOT NULL DEFAULT '',
  slik_reviewed_by_user_id TEXT,
  slik_reviewed_at TIMESTAMPTZ,
  documents_submitted_by_user_id TEXT,
  documents_submitted_at TIMESTAMPTZ,
  documents_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  sp3k_date TEXT,
  sp3k_note TEXT,
  akad_date TEXT,
  akad_note TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS submission_source TEXT;
-- Pengajuan lama tanpa sumber harus tetap tanpa sumber (aturan workflow berbeda), jadi kolom boleh NULL.
ALTER TABLE hck_applications ALTER COLUMN submission_source DROP NOT NULL;
ALTER TABLE hck_applications ALTER COLUMN submission_source DROP DEFAULT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS created_by_user_id TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS created_role TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS cancelled_by_user_id TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS cancelled_by_name TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS cancellation_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS review_note TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS reviewed_by_user_id TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS slik_outcome_note TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS slik_reviewed_by_user_id TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS slik_reviewed_at TIMESTAMPTZ;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS documents_submitted_by_user_id TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS documents_submitted_at TIMESTAMPTZ;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS documents_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS sp3k_date TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS sp3k_note TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS akad_date TEXT;
ALTER TABLE hck_applications ADD COLUMN IF NOT EXISTS akad_note TEXT;

CREATE TABLE IF NOT EXISTS hck_application_histories (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  note TEXT NOT NULL,
  changed_by_user_id TEXT NOT NULL,
  changed_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_documents (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  uploaded_by_user_id TEXT NOT NULL,
  category TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  status TEXT NOT NULL,
  review_note TEXT NOT NULL,
  verified_by_user_id TEXT,
  verified_by_name TEXT,
  verified_at TIMESTAMPTZ,
  revision_number INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_documents ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_documents ADD COLUMN IF NOT EXISTS verified_by_user_id TEXT;
ALTER TABLE hck_documents ADD COLUMN IF NOT EXISTS verified_by_name TEXT;
ALTER TABLE hck_documents ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS hck_surveys (
  id TEXT PRIMARY KEY,
  application_id TEXT,
  customer_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  location_note TEXT NOT NULL,
  customer_note TEXT NOT NULL DEFAULT '',
  recommended_at TEXT,
  recommended_location_note TEXT,
  recommendation_note TEXT NOT NULL DEFAULT '',
  decision_note TEXT,
  status TEXT NOT NULL,
  result_note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_surveys ALTER COLUMN application_id DROP NOT NULL;
ALTER TABLE hck_surveys ADD COLUMN IF NOT EXISTS recommended_at TEXT;
ALTER TABLE hck_surveys ADD COLUMN IF NOT EXISTS recommended_location_note TEXT;
ALTER TABLE hck_surveys ADD COLUMN IF NOT EXISTS customer_note TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_surveys ADD COLUMN IF NOT EXISTS recommendation_note TEXT NOT NULL DEFAULT '';
ALTER TABLE hck_surveys ADD COLUMN IF NOT EXISTS decision_note TEXT;

CREATE TABLE IF NOT EXISTS hck_sales (
  id TEXT PRIMARY KEY,
  sale_number TEXT NOT NULL UNIQUE,
  application_id TEXT,
  customer_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  house_type_id TEXT NOT NULL,
  house_unit_id TEXT NOT NULL,
  deal_price NUMERIC NOT NULL,
  booking_fee_paid NUMERIC NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL,
  verified_by_admin BOOLEAN NOT NULL DEFAULT false,
  sale_date TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_commissions (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  rule_value NUMERIC NOT NULL,
  amount NUMERIC NOT NULL,
  status TEXT NOT NULL,
  notes TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_commission_payments (
  id TEXT PRIMARY KEY,
  commission_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  amount_paid NUMERIC NOT NULL,
  payment_date TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  verified_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_commissions ADD COLUMN IF NOT EXISTS application_id TEXT;
ALTER TABLE hck_commission_payments ADD COLUMN IF NOT EXISTS proof_storage_key TEXT;
ALTER TABLE hck_commission_payments ADD COLUMN IF NOT EXISTS proof_original_name TEXT;
ALTER TABLE hck_commission_payments ADD COLUMN IF NOT EXISTS proof_mime_type TEXT;

CREATE TABLE IF NOT EXISTS hck_financial_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_financial_transactions (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  category_name TEXT NOT NULL,
  type TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  transaction_date TEXT NOT NULL,
  description TEXT NOT NULL,
  sale_id TEXT,
  attachment_ref TEXT,
  verification_status TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE hck_financial_transactions ADD COLUMN IF NOT EXISTS proof_storage_key TEXT;
ALTER TABLE hck_financial_transactions ADD COLUMN IF NOT EXISTS proof_original_name TEXT;
ALTER TABLE hck_financial_transactions ADD COLUMN IF NOT EXISTS proof_mime_type TEXT;

CREATE TABLE IF NOT EXISTS hck_sales_targets (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  period TEXT NOT NULL,
  target_units INTEGER NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (employee_id, period)
);

CREATE TABLE IF NOT EXISTS hck_finance_requests (
  id TEXT PRIMARY KEY,
  request_number TEXT NOT NULL UNIQUE,
  requester_user_id TEXT NOT NULL,
  requester_employee_id TEXT,
  requester_name TEXT NOT NULL,
  requester_position TEXT NOT NULL,
  request_date TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  category_id TEXT NOT NULL,
  category_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  top TEXT NOT NULL,
  document_storage_key TEXT NOT NULL,
  document_original_name TEXT NOT NULL,
  document_mime_type TEXT NOT NULL,
  status TEXT NOT NULL,
  decided_by_user_id TEXT,
  decided_by_name TEXT,
  decided_at TIMESTAMPTZ,
  rejection_reason TEXT,
  settlement_date TEXT,
  settlement_proof_storage_key TEXT,
  settlement_proof_original_name TEXT,
  settlement_proof_mime_type TEXT,
  settled_by_user_id TEXT,
  settled_by_name TEXT,
  settled_at TIMESTAMPTZ,
  transaction_id TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS hck_finance_requests_requester_idx ON hck_finance_requests (requester_user_id);

CREATE TABLE IF NOT EXISTS hck_chat_conversations (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  last_message_at TEXT NOT NULL,
  last_message_preview TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  link TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_news (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  content TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL,
  published BOOLEAN NOT NULL DEFAULT true,
  published_at TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_faqs (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  category TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hck_job_vacancies (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  location TEXT NOT NULL,
  employment_type TEXT NOT NULL,
  description TEXT NOT NULL,
  requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_open BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_job_applications (
  id TEXT PRIMARY KEY,
  vacancy_id TEXT NOT NULL,
  vacancy_title TEXT NOT NULL,
  applicant_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  cover_letter TEXT NOT NULL,
  cv_original_name TEXT NOT NULL,
  cv_storage_key TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_employee_attendance (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  attendance_date TEXT NOT NULL,
  status TEXT NOT NULL,
  marked_at TIMESTAMPTZ NOT NULL,
  explanation TEXT,
  proof_storage_key TEXT,
  proof_original_name TEXT,
  proof_mime_type TEXT,
  proof_size_bytes INTEGER,
  check_in_at TIMESTAMPTZ,
  check_out_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (employee_id, attendance_date)
);
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS explanation TEXT;
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS proof_storage_key TEXT;
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS proof_original_name TEXT;
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS proof_mime_type TEXT;
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS proof_size_bytes INTEGER;
-- Absensi wajah/GPS/IP: detail verifikasi masuk & pulang (foto, skor, lokasi, IP, tinjauan absen manual).
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS check_in_verification JSONB;
ALTER TABLE hck_employee_attendance ADD COLUMN IF NOT EXISTS check_out_verification JSONB;

-- Pengaturan absensi (satu baris id='default'): wajib wajah, lokasi kantor + radius, IP kantor.
CREATE TABLE IF NOT EXISTS hck_attendance_config (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

-- Pendaftaran wajah pegawai. Embedding disimpan TERENKRIPSI (AES-256-GCM, kunci FACE_DATA_KEY).
-- Status: MENUNGGU → AKTIF (disetujui Admin) | DITOLAK; AKTIF lama → DIGANTI saat pendaftaran baru disetujui.
CREATE TABLE IF NOT EXISTS hck_face_enrollments (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL,
  embeddings_enc TEXT,
  photo_storage_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  live_score REAL,
  duplicate_employee_id TEXT,
  duplicate_score REAL,
  consent_version TEXT NOT NULL,
  consent_at TIMESTAMPTZ NOT NULL,
  decided_by_user_id TEXT,
  decided_by_name TEXT,
  decided_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS hck_face_enrollments_employee_idx ON hck_face_enrollments (employee_id, status);

-- Log setiap percobaan verifikasi wajah (untuk batas 3x gagal → absen manual, dan penyetelan ambang).
CREATE TABLE IF NOT EXISTS hck_face_verifications (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  attendance_date TEXT NOT NULL,
  success BOOLEAN NOT NULL,
  reason TEXT,
  match_score REAL,
  live_score REAL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS hck_face_verifications_lookup_idx ON hck_face_verifications (employee_id, attendance_date, purpose);

CREATE TABLE IF NOT EXISTS hck_website_settings (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_security_records (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  data JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS hck_security_records_expires_idx ON hck_security_records (expires_at);

-- Versi data untuk pembaruan real-time lintas instance (lihat server/realtime.ts). Satu baris, id = 1.
CREATE TABLE IF NOT EXISTS hck_realtime_version (
  id INTEGER PRIMARY KEY,
  version BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS hck_audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL
);

-- Indeks pencarian akun (dibuat setelah semua tabel ada).
CREATE INDEX IF NOT EXISTS hck_customers_user_id_idx ON hck_customers (user_id);
CREATE INDEX IF NOT EXISTS hck_employees_user_id_idx ON hck_employees (user_id);
`;

/**
 * Audit SEC-018: sertifikat server database SELALU diverifikasi (Neon memakai CA publik yang dipercaya Node.js),
 * agar kredensial & data tidak bisa disadap lewat server palsu (MITM). Pengecualian hanya untuk PostgreSQL
 * internal bersertifikat self-signed: set DATABASE_SSL_ALLOW_SELF_SIGNED=true secara sadar (dicatat di log).
 */
export function buildNeonPoolConfig(connectionString: string, dbConfig: NeonDatabaseConfig, env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const allowSelfSigned = env.DATABASE_SSL_ALLOW_SELF_SIGNED?.trim().toLowerCase() === 'true';
  if (dbConfig.sslRequired && allowSelfSigned) {
    console.warn('[Database] PERINGATAN: verifikasi sertifikat TLS database dimatikan (DATABASE_SSL_ALLOW_SELF_SIGNED=true).');
  }
  return {
    // sslmode di URL diabaikan oleh opsi ssl di bawah; verifikasi ditentukan di sini.
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: dbConfig.sslRequired ? { rejectUnauthorized: !allowSelfSigned } : undefined,
  };
}

/**
 * Penulis INSERT per tabel (entity domain → kolom SQL). Dipakai sinkronisasi penuh dan oleh route
 * yang menulis langsung ke SQL lewat writeRow(). Semua kolom diverifikasi oleh test roundtrip.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RowWriter = (client: SqlExecutor, row: any) => Promise<void>;
const ROW_WRITERS: Record<string, RowWriter> = {
  hck_roles: async (client, r) => {
    await client.query(
      'INSERT INTO hck_roles (id, label, permissions) VALUES ($1, $2, $3::jsonb)',
      [r.id, r.label, JSON.stringify(r.permissions)]
    );
  },
  hck_users: async (client, u) => {
    await client.query(
      `INSERT INTO hck_users (id, username, email, name, nickname, whatsapp_number, tiktok_url, instagram_url, facebook_url, role, password_hash, is_active, firebase_uid, profile_photo_storage_key, sessions_valid_after, created_at, updated_at, email_verified, pending_email)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        u.id,
        u.username,
        u.email,
        u.name,
        u.nickname ?? null,
        u.whatsappNumber ?? null,
        u.tiktokUrl ?? null,
        u.instagramUrl ?? null,
        u.facebookUrl ?? null,
        u.role,
        u.passwordHash ?? null,
        u.isActive,
        u.firebaseUid ?? null,
        u.profilePhotoStorageKey ?? null,
        u.sessionsValidAfter ?? null,
        u.createdAt,
        u.updatedAt,
        u.emailVerified ?? true,
        u.pendingEmail ?? null,
      ]
    );
  },
  hck_employees: async (client, e) => {
    await client.query(
      `INSERT INTO hck_employees (id, user_id, name, email, phone, position, target_monthly_units, target_monthly_revenue, commission_rate_percent, is_active, created_at, updated_at, permissions)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)`,
      [
        e.id,
        e.userId,
        e.name,
        e.email,
        e.phone,
        e.position,
        e.targetMonthlyUnits,
        e.targetMonthlyRevenue,
        e.commissionRatePercent,
        e.isActive,
        e.createdAt,
        e.updatedAt,
        e.permissions ? JSON.stringify(e.permissions) : null,
      ]
    );
  },
  hck_customers: async (client, c) => {
    await client.query(
      `INSERT INTO hck_customers (id, user_id, employee_id, name, nik, phone, email, address, occupation, employment_type, marital_status, monthly_income, family_info, lead_source, interested_product_id, lead_status, notes, deleted_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
      [
        c.id,
        c.userId ?? null,
        c.employeeId,
        c.name,
        c.nik,
        c.phone,
        c.email,
        c.address,
        c.occupation,
        c.employmentType ?? null,
        c.maritalStatus ?? null,
        c.monthlyIncome,
        c.familyInfo,
        c.leadSource,
        c.interestedProductId ?? null,
        c.leadStatus,
        c.notes,
        c.deletedAt ?? null,
        c.createdAt,
        c.updatedAt,
      ]
    );
  },
  hck_projects: async (client, p) => {
    await client.query(
      `INSERT INTO hck_projects (id, slug, name, tagline, description, address, city, latitude, longitude, access_directions, nearby_facilities, facilities, legality_note, hero_image, gallery_images, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15::jsonb, $16, $17, $18)`,
      [
        p.id,
        p.slug,
        p.name,
        p.tagline,
        p.description,
        p.address,
        p.city,
        p.latitude,
        p.longitude,
        p.accessDirections,
        JSON.stringify(p.nearbyFacilities),
        JSON.stringify(p.facilities),
        p.legalityNote,
        p.heroImage,
        JSON.stringify(p.galleryImages),
        p.status,
        p.createdAt,
        p.updatedAt,
      ]
    );
  },
  hck_house_types: async (client, h) => {
    await client.query(
      `INSERT INTO hck_house_types (id, project_id, name, slug, price, price_note, land_area, building_area, bedrooms, bathrooms, carport, floors, specifications, floor_plan_image, image_url, description, created_at, updated_at, location, type_label, installment_10, installment_15, installment_20)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
      [
        h.id,
        h.projectId,
        h.name,
        h.slug,
        h.price,
        h.priceNote,
        h.landArea,
        h.buildingArea,
        h.bedrooms,
        h.bathrooms,
        h.carport,
        h.floors,
        JSON.stringify(h.specifications),
        h.floorPlanImage,
        h.imageUrl,
        h.description,
        h.createdAt,
        h.updatedAt,
        h.location ?? '',
        h.typeLabel ?? '',
        h.installment10 ?? 0,
        h.installment15 ?? 0,
        h.installment20 ?? 0,
      ]
    );
  },
  hck_house_units: async (client, u) => {
    await client.query(
      `INSERT INTO hck_house_units (id, project_id, house_type_id, block_code, land_area, building_area, price, status, notes, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        u.id,
        u.projectId,
        u.houseTypeId,
        u.blockCode,
        u.landArea,
        u.buildingArea,
        u.price,
        u.status,
        u.notes ?? null,
        u.createdAt,
        u.updatedAt,
      ]
    );
  },
  hck_leads: async (client, l) => {
    await client.query(
      `INSERT INTO hck_leads (id, employee_id, project_id, house_type_id, name, phone, email, message, source, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        l.id,
        l.employeeId ?? null,
        l.projectId ?? null,
        l.houseTypeId ?? null,
        l.name,
        l.phone,
        l.email,
        l.message,
        l.source,
        l.status,
        l.createdAt,
        l.updatedAt,
      ]
    );
  },
  hck_lead_activities: async (client, a) => {
    await client.query(
      `INSERT INTO hck_lead_activities (id, lead_id, employee_id, employee_name, note, status_after, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [a.id, a.leadId, a.employeeId, a.employeeName, a.note, a.statusAfter, a.createdAt]
    );
  },
  hck_applications: async (client, a) => {
    await client.query(
      `INSERT INTO hck_applications (id, application_number, customer_id, employee_id, project_id, house_type_id, house_unit_id, stage, created_by_user_id, created_role, cancelled_by_user_id, cancelled_by_name, cancelled_at, cancellation_reason, bank_name, bank_approval_status, applicant_name, applicant_phone, applicant_email, occupation, monthly_income, additional_notes, submission_source, review_note, reviewed_by_user_id, reviewed_at, slik_outcome_note, slik_reviewed_by_user_id, slik_reviewed_at, documents_submitted_by_user_id, documents_submitted_at, documents_snapshot, sp3k_date, sp3k_note, akad_date, akad_note, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38)`,
      [
        a.id,
        a.applicationNumber,
        a.customerId,
        a.employeeId,
        a.projectId,
        a.houseTypeId,
        a.houseUnitId ?? null,
        a.stage,
        a.createdByUserId ?? null,
        a.createdRole ?? null,
        a.cancelledByUserId ?? null,
        a.cancelledByName ?? null,
        a.cancelledAt ?? null,
        a.cancellationReason ?? '',
        a.bankName ?? null,
        a.bankApprovalStatus,
        a.applicantName,
        a.applicantPhone,
        a.applicantEmail,
        a.occupation,
        a.monthlyIncome,
        a.additionalNotes,
        a.submissionSource ?? null,
        a.reviewNote ?? '',
        a.reviewedByUserId ?? null,
        a.reviewedAt ?? null,
        a.slikOutcomeNote ?? '',
        a.slikReviewedByUserId ?? null,
        a.slikReviewedAt ?? null,
        a.documentsSubmittedByUserId ?? null,
        a.documentsSubmittedAt ?? null,
        JSON.stringify(a.documentsSnapshot ?? []),
        a.sp3kDate ?? null,
        a.sp3kNote ?? null,
        a.akadDate ?? null,
        a.akadNote ?? null,
        a.createdAt,
        a.updatedAt,
      ]
    );
  },
  hck_application_histories: async (client, h) => {
    await client.query(
      `INSERT INTO hck_application_histories (id, application_id, stage, note, changed_by_user_id, changed_by_name, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [h.id, h.applicationId, h.stage, h.note, h.changedByUserId, h.changedByName, h.createdAt]
    );
  },
  hck_documents: async (client, d) => {
    await client.query(
      `INSERT INTO hck_documents (id, application_id, customer_id, uploaded_by_user_id, category, original_name, mime_type, size_bytes, storage_key, status, review_note, description, verified_by_user_id, verified_by_name, verified_at, revision_number, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        d.id,
        d.applicationId,
        d.customerId,
        d.uploadedByUserId,
        d.category,
        d.originalName,
        d.mimeType,
        d.sizeBytes,
        d.storageKey,
        d.status,
        d.reviewNote,
        d.description ?? '',
        d.verifiedByUserId ?? null,
        d.verifiedByName ?? null,
        d.verifiedAt ?? null,
        d.revisionNumber,
        d.createdAt,
        d.updatedAt,
      ]
    );
  },
  hck_surveys: async (client, s) => {
    await client.query(
      `INSERT INTO hck_surveys (id, application_id, customer_id, employee_id, scheduled_at, location_note, customer_note, recommended_at, recommended_location_note, recommendation_note, decision_note, status, result_note, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        s.id,
        s.applicationId ?? null,
        s.customerId,
        s.employeeId,
        s.scheduledAt,
        s.locationNote,
        s.customerNote ?? '',
        s.recommendedAt ?? null,
        s.recommendedLocationNote ?? null,
        s.recommendationNote ?? '',
        s.decisionNote ?? null,
        s.status,
        s.resultNote,
        s.createdAt,
        s.updatedAt,
      ]
    );
  },
  hck_sales: async (client, s) => {
    await client.query(
      `INSERT INTO hck_sales (id, sale_number, application_id, customer_id, employee_id, project_id, house_type_id, house_unit_id, deal_price, booking_fee_paid, payment_method, status, verified_by_admin, sale_date, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        s.id,
        s.saleNumber,
        s.applicationId ?? null,
        s.customerId,
        s.employeeId,
        s.projectId,
        s.houseTypeId,
        s.houseUnitId,
        s.dealPrice,
        s.bookingFeePaid,
        s.paymentMethod,
        s.status,
        s.verifiedByAdmin,
        s.saleDate,
        s.createdAt,
        s.updatedAt,
      ]
    );
  },
  hck_commissions: async (client, c) => {
    await client.query(
      `INSERT INTO hck_commissions (id, sale_id, employee_id, rule_type, rule_value, amount, status, notes, created_at, updated_at, application_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        c.id,
        c.saleId,
        c.employeeId,
        c.ruleType,
        c.ruleValue,
        c.amount,
        c.status,
        c.notes,
        c.createdAt,
        c.updatedAt,
        c.applicationId ?? null,
      ]
    );
  },
  hck_commission_payments: async (client, p) => {
    await client.query(
      `INSERT INTO hck_commission_payments (id, commission_id, employee_id, amount_paid, payment_date, reference_number, verified_by_user_id, created_at, proof_storage_key, proof_original_name, proof_mime_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        p.id,
        p.commissionId,
        p.employeeId,
        p.amountPaid,
        p.paymentDate,
        p.referenceNumber,
        p.verifiedByUserId,
        p.createdAt,
        p.proofStorageKey ?? null,
        p.proofOriginalName ?? null,
        p.proofMimeType ?? null,
      ]
    );
  },
  hck_financial_categories: async (client, fc) => {
    await client.query(
      'INSERT INTO hck_financial_categories (id, name, type, description) VALUES ($1, $2, $3, $4)',
      [fc.id, fc.name, fc.type, fc.description]
    );
  },
  hck_financial_transactions: async (client, tx) => {
    await client.query(
      `INSERT INTO hck_financial_transactions (id, category_id, category_name, type, amount, transaction_date, description, sale_id, attachment_ref, verification_status, created_by_user_id, created_at, updated_at, proof_storage_key, proof_original_name, proof_mime_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        tx.id,
        tx.categoryId,
        tx.categoryName,
        tx.type,
        tx.amount,
        tx.transactionDate,
        tx.description,
        tx.saleId ?? null,
        tx.attachmentRef ?? null,
        tx.verificationStatus,
        tx.createdByUserId,
        tx.createdAt,
        tx.updatedAt,
        tx.proofStorageKey ?? null,
        tx.proofOriginalName ?? null,
        tx.proofMimeType ?? null,
      ]
    );
  },
  hck_chat_conversations: async (client, cv) => {
    await client.query(
      `INSERT INTO hck_chat_conversations (id, customer_id, employee_id, customer_name, employee_name, last_message_at, last_message_preview)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [cv.id, cv.customerId, cv.employeeId, cv.customerName, cv.employeeName, cv.lastMessageAt, cv.lastMessagePreview]
    );
  },
  hck_chat_messages: async (client, cm) => {
    await client.query(
      `INSERT INTO hck_chat_messages (id, conversation_id, sender_user_id, sender_name, sender_role, message, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [cm.id, cm.conversationId, cm.senderUserId, cm.senderName, cm.senderRole, cm.message, cm.isRead, cm.createdAt]
    );
  },
  hck_notifications: async (client, n) => {
    await client.query(
      `INSERT INTO hck_notifications (id, user_id, title, message, category, is_read, link, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [n.id, n.userId, n.title, n.message, n.category, n.isRead, n.link ?? null, n.createdAt]
    );
  },
  hck_news: async (client, n) => {
    await client.query(
      `INSERT INTO hck_news (id, slug, title, category, excerpt, content, thumbnail_url, published, published_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        n.id,
        n.slug,
        n.title,
        n.category,
        n.excerpt,
        n.content,
        n.thumbnailUrl,
        n.published,
        n.publishedAt,
        n.createdAt,
        n.updatedAt,
      ]
    );
  },
  hck_faqs: async (client, f) => {
    await client.query(
      'INSERT INTO hck_faqs (id, question, answer, category, sort_order) VALUES ($1, $2, $3, $4, $5)',
      [f.id, f.question, f.answer, f.category, f.order]
    );
  },
  hck_job_vacancies: async (client, j) => {
    await client.query(
      `INSERT INTO hck_job_vacancies (id, title, department, location, employment_type, description, requirements, is_open, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [
        j.id,
        j.title,
        j.department,
        j.location,
        j.employmentType,
        j.description,
        JSON.stringify(j.requirements),
        j.isOpen,
        j.createdAt,
      ]
    );
  },
  hck_job_applications: async (client, ja) => {
    await client.query(
      `INSERT INTO hck_job_applications (id, vacancy_id, vacancy_title, applicant_name, email, phone, cover_letter, cv_original_name, cv_storage_key, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ja.id,
        ja.vacancyId,
        ja.vacancyTitle,
        ja.applicantName,
        ja.email,
        ja.phone,
        ja.coverLetter,
        ja.cvOriginalName,
        ja.cvStorageKey,
        ja.status,
        ja.createdAt,
      ]
    );
  },
  hck_finance_requests: async (client, fr) => {
    await insertFinanceRequestRow(client, fr);
  },
  hck_sales_targets: async (client, target) => {
    await client.query(
      `INSERT INTO hck_sales_targets (id, employee_id, period, target_units, updated_by_user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [target.id, target.employeeId, target.period, target.targetUnits, target.updatedByUserId, target.createdAt, target.updatedAt]
    );
  },
  hck_employee_attendance: async (client, record) => {
    await client.query(
      `INSERT INTO hck_employee_attendance (id, employee_id, attendance_date, status, marked_at, explanation, proof_storage_key, proof_original_name, proof_mime_type, proof_size_bytes, check_in_at, check_out_at, created_at, updated_at, check_in_verification, check_out_verification)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb)`,
      [
        record.id,
        record.employeeId,
        record.date,
        record.status,
        record.markedAt,
        record.explanation ?? null,
        record.proofStorageKey ?? null,
        record.proofOriginalName ?? null,
        record.proofMimeType ?? null,
        record.proofSizeBytes ?? null,
        record.checkInAt ?? null,
        record.checkOutAt ?? null,
        record.createdAt,
        record.updatedAt,
        record.checkInVerification ? JSON.stringify(record.checkInVerification) : null,
        record.checkOutVerification ? JSON.stringify(record.checkOutVerification) : null,
      ]
    );
  },
  hck_audit_logs: async (client, al) => {
    await client.query(
      `INSERT INTO hck_audit_logs (id, actor_user_id, actor_name, actor_role, action, entity, entity_id, ip_address, before_data, after_data, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)`,
      [
        al.id,
        al.actorUserId,
        al.actorName,
        al.actorRole,
        al.action,
        al.entity,
        al.entityId,
        al.ipAddress,
        al.beforeData ? JSON.stringify(al.beforeData) : null,
        al.afterData ? JSON.stringify(al.afterData) : null,
        al.createdAt,
      ]
    );
  },
  hck_website_settings: async (client, row) => {
    // Satu baris JSON: row = { id: 'default', payload: WebsiteSetting } — payload disimpan apa adanya.
    await client.query(
      'INSERT INTO hck_website_settings (id, payload, updated_at) VALUES ($1, $2::jsonb, $3)',
      ['default', JSON.stringify(row.payload), row.payload.updatedAt]
    );
  },
};
export type WritableTable = (typeof NEON_TABLES)[number];

const ROW_MAPPERS = {
  hck_users: (row: unknown) => mapUserRow(row),
  hck_employees: (row: unknown) => mapEmployeeRow(row),
  hck_customers: (row: unknown) => mapCustomerRow(row),
  hck_chat_conversations: (row: unknown) => mapConversationRow(row),
  hck_audit_logs: (row: unknown) => mapAuditRow(row),
  hck_documents: (row: unknown) => mapDocumentRow(row),
  hck_house_units: (row: unknown) => mapHouseUnitRow(row),
  hck_projects: (row: unknown) => mapProjectRow(row),
  hck_house_types: (row: unknown) => mapHouseTypeRow(row),
  hck_leads: (row: unknown) => mapLeadRow(row),
  hck_lead_activities: (row: unknown) => mapLeadActivityRow(row),
  hck_applications: (row: unknown) => mapApplicationRow(row),
  hck_application_histories: (row: unknown) => mapApplicationHistoryRow(row),
  hck_surveys: (row: unknown) => mapSurveyRow(row),
  hck_notifications: (row: unknown) => mapNotificationRow(row),
  hck_sales: (row: unknown) => mapSaleRow(row),
  hck_commissions: (row: unknown) => mapCommissionRow(row),
  hck_commission_payments: (row: unknown) => mapCommissionPaymentRow(row),
  hck_financial_transactions: (row: unknown) => mapFinancialTransactionRow(row),
  hck_financial_categories: (row: unknown) => mapFinancialCategoryRow(row),
  hck_chat_messages: (row: unknown) => mapChatMessageRow(row),
  hck_news: (row: unknown) => mapNewsRow(row),
  hck_faqs: (row: unknown) => mapFaqRow(row),
  hck_job_vacancies: (row: unknown) => mapJobVacancyRow(row),
  hck_job_applications: (row: unknown) => mapJobApplicationRow(row),
  hck_employee_attendance: (row: unknown) => mapAttendanceRow(row),
  hck_finance_requests: (row: unknown) => mapFinanceRequestRow(row),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  hck_sales_targets: (r: any): SalesTarget => ({
    id: r.id,
    employeeId: r.employee_id,
    period: r.period,
    targetUnits: Number(r.target_units),
    updatedByUserId: r.updated_by_user_id,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }),
  hck_roles: (row: unknown) => mapRoleRow(row),
} as const;
export type MappedTable = keyof typeof ROW_MAPPERS;
export type MappedRow<K extends MappedTable> = ReturnType<(typeof ROW_MAPPERS)[K]>;

/** Menulis satu entity (ganti penuh: hapus baris lama lalu INSERT) di dalam transaksi pemanggil. */
export async function writeRow<R extends { id: string }>(tx: SqlExecutor, table: WritableTable, row: R): Promise<void> {
  await tx.query(`DELETE FROM ${table} WHERE id = $1`, [row.id]);
  await ROW_WRITERS[table](tx, row);
}

export async function deleteRowsById(tx: SqlExecutor, table: WritableTable, ids: string[]): Promise<void> {
  if (ids.length > 0) await tx.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [ids]);
}

/**
 * SELECT lalu petakan ke objek domain. `where`/`orderBy` adalah potongan SQL statis milik pemanggil
 * (bukan input pengguna); nilai dinamis selalu lewat `params`.
 */
export async function selectRows<K extends MappedTable>(
  db: SqlExecutor,
  table: K,
  options: { where?: string; params?: unknown[]; orderBy?: string; limit?: number; forUpdate?: boolean } = {}
): Promise<Array<MappedRow<K>>> {
  const sqlText = [
    `SELECT * FROM ${table}`,
    options.where ? `WHERE ${options.where}` : '',
    options.orderBy ? `ORDER BY ${options.orderBy}` : '',
    options.limit ? `LIMIT ${Math.max(1, Math.floor(options.limit))}` : '',
    options.forUpdate ? 'FOR UPDATE' : '',
  ].filter(Boolean).join(' ');
  const { rows } = await db.query(sqlText, options.params ?? []);
  return rows.map((row) => ROW_MAPPERS[table](row) as MappedRow<K>);
}

/** Pengaturan website (satu baris JSON). */
export async function readWebsiteSettings(db: SqlExecutor): Promise<WebsiteSetting | null> {
  const { rows } = await db.query('SELECT payload FROM hck_website_settings WHERE id = $1', ['default']);
  return (rows[0]?.payload as WebsiteSetting | undefined) ?? null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapSaleRow(s: any): Sale {
  return {
    id: s.id,
    saleNumber: s.sale_number,
    applicationId: s.application_id ?? undefined,
    customerId: s.customer_id,
    employeeId: s.employee_id,
    projectId: s.project_id,
    houseTypeId: s.house_type_id,
    houseUnitId: s.house_unit_id,
    dealPrice: Number(s.deal_price),
    bookingFeePaid: Number(s.booking_fee_paid),
    paymentMethod: s.payment_method,
    status: s.status,
    verifiedByAdmin: s.verified_by_admin,
    saleDate: s.sale_date,
    createdAt: new Date(s.created_at).toISOString(),
    updatedAt: new Date(s.updated_at).toISOString(),
  } as Sale;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapCommissionRow(c: any): Commission {
  return {
    id: c.id,
    saleId: c.sale_id,
    applicationId: c.application_id ?? undefined,
    employeeId: c.employee_id,
    ruleType: c.rule_type,
    ruleValue: Number(c.rule_value),
    amount: Number(c.amount),
    status: c.status,
    notes: c.notes,
    createdAt: new Date(c.created_at).toISOString(),
    updatedAt: new Date(c.updated_at).toISOString(),
  } as Commission;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapCommissionPaymentRow(p: any): CommissionPayment {
  return {
    id: p.id,
    commissionId: p.commission_id,
    employeeId: p.employee_id,
    amountPaid: Number(p.amount_paid),
    paymentDate: p.payment_date,
    referenceNumber: p.reference_number,
    verifiedByUserId: p.verified_by_user_id,
    proofStorageKey: p.proof_storage_key ?? undefined,
    proofOriginalName: p.proof_original_name ?? undefined,
    proofMimeType: p.proof_mime_type ?? undefined,
    createdAt: new Date(p.created_at).toISOString(),
  } as CommissionPayment;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapFinancialCategoryRow(fc: any): FinancialCategory {
  return {
    id: fc.id,
    name: fc.name,
    type: fc.type,
    description: fc.description,
  } as FinancialCategory;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapFinancialTransactionRow(tx: any): FinancialTransaction {
  return {
    id: tx.id,
    categoryId: tx.category_id,
    categoryName: tx.category_name,
    type: tx.type,
    amount: Number(tx.amount),
    transactionDate: tx.transaction_date,
    description: tx.description,
    saleId: tx.sale_id ?? undefined,
    attachmentRef: tx.attachment_ref ?? undefined,
    proofStorageKey: tx.proof_storage_key ?? undefined,
    proofOriginalName: tx.proof_original_name ?? undefined,
    proofMimeType: tx.proof_mime_type ?? undefined,
    verificationStatus: tx.verification_status,
    createdByUserId: tx.created_by_user_id,
    createdAt: new Date(tx.created_at).toISOString(),
    updatedAt: new Date(tx.updated_at).toISOString(),
  } as FinancialTransaction;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapChatMessageRow(cm: any): ChatMessage {
  return {
    id: cm.id,
    conversationId: cm.conversation_id,
    senderUserId: cm.sender_user_id,
    senderName: cm.sender_name,
    senderRole: cm.sender_role,
    message: cm.message,
    isRead: cm.is_read,
    createdAt: new Date(cm.created_at).toISOString(),
  } as ChatMessage;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapNewsRow(n: any): NewsArticle {
  return {
    id: n.id,
    slug: n.slug,
    title: n.title,
    category: n.category,
    excerpt: n.excerpt,
    content: n.content,
    thumbnailUrl: n.thumbnail_url,
    published: n.published,
    publishedAt: n.published_at,
    createdAt: new Date(n.created_at).toISOString(),
    updatedAt: new Date(n.updated_at).toISOString(),
  } as NewsArticle;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapFaqRow(f: any): FaqItem {
  return {
    id: f.id,
    question: f.question,
    answer: f.answer,
    category: f.category,
    order: Number(f.sort_order),
  } as FaqItem;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapJobVacancyRow(j: any): JobVacancy {
  return {
    id: j.id,
    title: j.title,
    department: j.department,
    location: j.location,
    employmentType: j.employment_type,
    description: j.description,
    requirements: j.requirements,
    isOpen: j.is_open,
    createdAt: new Date(j.created_at).toISOString(),
  } as JobVacancy;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapJobApplicationRow(ja: any): JobApplication {
  return {
    id: ja.id,
    vacancyId: ja.vacancy_id,
    vacancyTitle: ja.vacancy_title,
    applicantName: ja.applicant_name,
    email: ja.email,
    phone: ja.phone,
    coverLetter: ja.cover_letter,
    cvOriginalName: ja.cv_original_name,
    cvStorageKey: ja.cv_storage_key,
    status: ja.status,
    createdAt: new Date(ja.created_at).toISOString(),
  } as JobApplication;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapAttendanceRow(record: any): EmployeeAttendance {
  return {
    id: record.id,
    employeeId: record.employee_id,
    date: record.attendance_date,
    status: record.status,
    markedAt: new Date(record.marked_at).toISOString(),
    explanation: record.explanation ?? undefined,
    proofStorageKey: record.proof_storage_key ?? undefined,
    proofOriginalName: record.proof_original_name ?? undefined,
    proofMimeType: record.proof_mime_type ?? undefined,
    proofSizeBytes: record.proof_size_bytes ?? undefined,
    checkInAt: record.check_in_at ? new Date(record.check_in_at).toISOString() : undefined,
    checkOutAt: record.check_out_at ? new Date(record.check_out_at).toISOString() : undefined,
    checkInVerification: record.check_in_verification ?? undefined,
    checkOutVerification: record.check_out_verification ?? undefined,
    createdAt: new Date(record.created_at).toISOString(),
    updatedAt: new Date(record.updated_at).toISOString(),
  } as EmployeeAttendance;
}

/** Kolom hck_finance_requests (urutan sama dengan nilai di insertFinanceRequestRow). */
const FINANCE_REQUEST_COLUMNS = [
  'id', 'request_number', 'requester_user_id', 'requester_employee_id', 'requester_name', 'requester_position', 'request_date',
  'amount', 'category_id', 'category_name', 'description', 'top', 'document_storage_key', 'document_original_name',
  'document_mime_type', 'status', 'decided_by_user_id', 'decided_by_name', 'decided_at', 'rejection_reason', 'settlement_date',
  'settlement_proof_storage_key', 'settlement_proof_original_name', 'settlement_proof_mime_type', 'settled_by_user_id',
  'settled_by_name', 'settled_at', 'transaction_id', 'created_at', 'updated_at',
];

export async function insertFinanceRequestRow(client: SqlExecutor, fr: FinanceRequest): Promise<void> {
  await client.query(
    `INSERT INTO hck_finance_requests (${FINANCE_REQUEST_COLUMNS.join(', ')})
     VALUES (${FINANCE_REQUEST_COLUMNS.map((_, index) => `$${index + 1}`).join(', ')})`,
    [
      fr.id, fr.requestNumber, fr.requesterUserId, fr.requesterEmployeeId ?? null, fr.requesterName, fr.requesterPosition, fr.requestDate,
      fr.amount, fr.categoryId, fr.categoryName, fr.description, fr.top, fr.documentStorageKey, fr.documentOriginalName,
      fr.documentMimeType, fr.status, fr.decidedByUserId ?? null, fr.decidedByName ?? null, fr.decidedAt ?? null, fr.rejectionReason ?? null,
      fr.settlementDate ?? null, fr.settlementProofStorageKey ?? null, fr.settlementProofOriginalName ?? null, fr.settlementProofMimeType ?? null,
      fr.settledByUserId ?? null, fr.settledByName ?? null, fr.settledAt ?? null, fr.transactionId ?? null, fr.createdAt, fr.updatedAt,
    ]
  );
}

const isoOrUndefined = (value: unknown) => (value ? new Date(value as string).toISOString() : undefined);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapFinanceRequestRow(r: any): FinanceRequest {
  return {
    id: r.id,
    requestNumber: r.request_number,
    requesterUserId: r.requester_user_id,
    requesterEmployeeId: r.requester_employee_id ?? undefined,
    requesterName: r.requester_name,
    requesterPosition: r.requester_position,
    requestDate: r.request_date,
    amount: Number(r.amount),
    categoryId: r.category_id,
    categoryName: r.category_name,
    description: r.description ?? '',
    top: r.top,
    documentStorageKey: r.document_storage_key,
    documentOriginalName: r.document_original_name,
    documentMimeType: r.document_mime_type,
    status: r.status,
    decidedByUserId: r.decided_by_user_id ?? undefined,
    decidedByName: r.decided_by_name ?? undefined,
    decidedAt: isoOrUndefined(r.decided_at),
    rejectionReason: r.rejection_reason ?? undefined,
    settlementDate: r.settlement_date ?? undefined,
    settlementProofStorageKey: r.settlement_proof_storage_key ?? undefined,
    settlementProofOriginalName: r.settlement_proof_original_name ?? undefined,
    settlementProofMimeType: r.settlement_proof_mime_type ?? undefined,
    settledByUserId: r.settled_by_user_id ?? undefined,
    settledByName: r.settled_by_name ?? undefined,
    settledAt: isoOrUndefined(r.settled_at),
    transactionId: r.transaction_id ?? undefined,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapRoleRow(r: any): RolePermission {
  return { id: r.id, label: r.label, permissions: r.permissions } as RolePermission;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapUserRow(u: any): UserAccount {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    name: u.name,
    nickname: u.nickname ?? undefined,
    whatsappNumber: u.whatsapp_number ?? undefined,
    tiktokUrl: u.tiktok_url ?? undefined,
    instagramUrl: u.instagram_url ?? undefined,
    facebookUrl: u.facebook_url ?? undefined,
    role: u.role,
    passwordHash: u.password_hash ?? undefined,
    isActive: u.is_active,
    firebaseUid: u.firebase_uid ?? undefined,
    profilePhotoStorageKey: u.profile_photo_storage_key ?? undefined,
    sessionsValidAfter: u.sessions_valid_after ? new Date(u.sessions_valid_after).toISOString() : undefined,
    emailVerified: u.email_verified !== false,
    pendingEmail: u.pending_email ?? undefined,
    createdAt: new Date(u.created_at).toISOString(),
    updatedAt: new Date(u.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapEmployeeRow(e: any): Employee {
  return {
    id: e.id,
    userId: e.user_id,
    name: e.name,
    email: e.email,
    phone: e.phone,
    position: e.position,
    targetMonthlyUnits: Number(e.target_monthly_units),
    targetMonthlyRevenue: Number(e.target_monthly_revenue),
    commissionRatePercent: Number(e.commission_rate_percent),
    isActive: e.is_active,
    permissions: Array.isArray(e.permissions) ? e.permissions : undefined,
    createdAt: new Date(e.created_at).toISOString(),
    updatedAt: new Date(e.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapCustomerRow(c: any): Customer {
  return {
    id: c.id,
    userId: c.user_id ?? undefined,
    employeeId: c.employee_id,
    name: c.name,
    nik: c.nik,
    phone: c.phone,
    email: c.email,
    address: c.address,
    occupation: c.occupation,
    employmentType: c.employment_type ?? undefined,
    maritalStatus: c.marital_status ?? undefined,
    monthlyIncome: Number(c.monthly_income),
    familyInfo: c.family_info,
    leadSource: c.lead_source,
    interestedProductId: c.interested_product_id ?? undefined,
    leadStatus: c.lead_status,
    notes: c.notes,
    deletedAt: c.deleted_at ?? null,
    createdAt: new Date(c.created_at).toISOString(),
    updatedAt: new Date(c.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapConversationRow(cv: any): ChatConversation {
  return {
    id: cv.id,
    customerId: cv.customer_id,
    employeeId: cv.employee_id,
    customerName: cv.customer_name,
    employeeName: cv.employee_name,
    lastMessageAt: cv.last_message_at,
    lastMessagePreview: cv.last_message_preview,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapLeadRow(l: any): Lead {
  return {
    id: l.id,
    employeeId: l.employee_id ?? undefined,
    projectId: l.project_id ?? undefined,
    houseTypeId: l.house_type_id ?? undefined,
    name: l.name,
    phone: l.phone,
    email: l.email,
    message: l.message,
    source: l.source,
    status: l.status,
    createdAt: new Date(l.created_at).toISOString(),
    updatedAt: new Date(l.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapLeadActivityRow(a: any): LeadActivity {
  return {
    id: a.id,
    leadId: a.lead_id,
    employeeId: a.employee_id,
    employeeName: a.employee_name,
    note: a.note,
    statusAfter: a.status_after,
    createdAt: new Date(a.created_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapApplicationRow(a: any): Application {
  return {
    id: a.id,
    applicationNumber: a.application_number,
    customerId: a.customer_id,
    employeeId: a.employee_id,
    projectId: a.project_id,
    houseTypeId: a.house_type_id,
    houseUnitId: a.house_unit_id ?? undefined,
    stage: a.stage,
    submissionSource: a.submission_source ?? undefined,
    createdByUserId: a.created_by_user_id ?? undefined,
    createdRole: a.created_role ?? undefined,
    cancelledByUserId: a.cancelled_by_user_id ?? undefined,
    cancelledByName: a.cancelled_by_name ?? undefined,
    cancelledAt: a.cancelled_at ? new Date(a.cancelled_at).toISOString() : undefined,
    cancellationReason: a.cancellation_reason ?? '',
    reviewNote: a.review_note ?? '',
    reviewedByUserId: a.reviewed_by_user_id ?? undefined,
    reviewedAt: a.reviewed_at ? new Date(a.reviewed_at).toISOString() : undefined,
    slikOutcomeNote: a.slik_outcome_note ?? '',
    slikReviewedByUserId: a.slik_reviewed_by_user_id ?? undefined,
    slikReviewedAt: a.slik_reviewed_at ? new Date(a.slik_reviewed_at).toISOString() : undefined,
    documentsSubmittedByUserId: a.documents_submitted_by_user_id ?? undefined,
    documentsSubmittedAt: a.documents_submitted_at ? new Date(a.documents_submitted_at).toISOString() : undefined,
    documentsSnapshot: a.documents_snapshot ?? [],
    bankName: a.bank_name ?? undefined,
    sp3kDate: a.sp3k_date ?? undefined,
    sp3kNote: a.sp3k_note ?? undefined,
    akadDate: a.akad_date ?? undefined,
    akadNote: a.akad_note ?? undefined,
    bankApprovalStatus: a.bank_approval_status,
    applicantName: a.applicant_name,
    applicantPhone: a.applicant_phone,
    applicantEmail: a.applicant_email,
    occupation: a.occupation,
    monthlyIncome: Number(a.monthly_income),
    additionalNotes: a.additional_notes,
    createdAt: new Date(a.created_at).toISOString(),
    updatedAt: new Date(a.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapApplicationHistoryRow(h: any): ApplicationStatusHistory {
  return {
    id: h.id,
    applicationId: h.application_id,
    stage: h.stage,
    note: h.note,
    changedByUserId: h.changed_by_user_id,
    changedByName: h.changed_by_name,
    createdAt: new Date(h.created_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapSurveyRow(s: any): Survey {
  return {
    id: s.id,
    applicationId: s.application_id ?? undefined,
    customerId: s.customer_id,
    employeeId: s.employee_id,
    scheduledAt: s.scheduled_at,
    locationNote: s.location_note,
    customerNote: s.customer_note ?? '',
    recommendedAt: s.recommended_at ?? undefined,
    recommendedLocationNote: s.recommended_location_note ?? undefined,
    recommendationNote: s.recommendation_note ?? '',
    decisionNote: s.decision_note ?? undefined,
    status: s.status,
    resultNote: s.result_note,
    createdAt: new Date(s.created_at).toISOString(),
    updatedAt: new Date(s.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapNotificationRow(n: any): NotificationItem {
  return {
    id: n.id,
    userId: n.user_id,
    title: n.title,
    message: n.message,
    category: n.category,
    isRead: n.is_read,
    link: n.link ?? undefined,
    createdAt: new Date(n.created_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDocumentRow(d: any): DocumentRecord {
  return {
    id: d.id,
    applicationId: d.application_id,
    customerId: d.customer_id,
    uploadedByUserId: d.uploaded_by_user_id,
    category: d.category,
    description: d.description ?? '',
    originalName: d.original_name,
    mimeType: d.mime_type,
    sizeBytes: Number(d.size_bytes),
    storageKey: d.storage_key,
    status: d.status,
    reviewNote: d.review_note,
    verifiedByUserId: d.verified_by_user_id ?? undefined,
    verifiedByName: d.verified_by_name ?? undefined,
    verifiedAt: d.verified_at ? new Date(d.verified_at).toISOString() : undefined,
    revisionNumber: Number(d.revision_number),
    createdAt: new Date(d.created_at).toISOString(),
    updatedAt: new Date(d.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapHouseUnitRow(u: any): HouseUnit {
  return {
    id: u.id,
    projectId: u.project_id,
    houseTypeId: u.house_type_id,
    blockCode: u.block_code,
    landArea: Number(u.land_area),
    buildingArea: Number(u.building_area),
    price: Number(u.price),
    status: u.status,
    notes: u.notes ?? undefined,
    createdAt: new Date(u.created_at).toISOString(),
    updatedAt: new Date(u.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapProjectRow(p: any): Project {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    tagline: p.tagline,
    description: p.description,
    address: p.address,
    city: p.city,
    latitude: Number(p.latitude),
    longitude: Number(p.longitude),
    accessDirections: p.access_directions,
    nearbyFacilities: p.nearby_facilities,
    facilities: p.facilities,
    legalityNote: p.legality_note,
    heroImage: p.hero_image,
    galleryImages: p.gallery_images,
    status: p.status,
    createdAt: new Date(p.created_at).toISOString(),
    updatedAt: new Date(p.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapHouseTypeRow(h: any): HouseType {
  return {
    id: h.id,
    projectId: h.project_id,
    name: h.name,
    slug: h.slug,
    price: Number(h.price),
    priceNote: h.price_note,
    landArea: Number(h.land_area),
    buildingArea: Number(h.building_area),
    bedrooms: Number(h.bedrooms),
    bathrooms: Number(h.bathrooms),
    carport: Number(h.carport),
    floors: Number(h.floors),
    specifications: h.specifications,
    floorPlanImage: h.floor_plan_image,
    imageUrl: h.image_url,
    description: h.description,
    location: h.location ?? '',
    typeLabel: h.type_label ?? '',
    installment10: Number(h.installment_10 ?? 0),
    installment15: Number(h.installment_15 ?? 0),
    installment20: Number(h.installment_20 ?? 0),
    createdAt: new Date(h.created_at).toISOString(),
    updatedAt: new Date(h.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapAuditRow(al: any): AuditLog {
  return {
    id: al.id,
    actorUserId: al.actor_user_id,
    actorName: al.actor_name,
    actorRole: al.actor_role,
    action: al.action,
    entity: al.entity,
    entityId: al.entity_id,
    ipAddress: al.ip_address,
    beforeData: al.before_data,
    afterData: al.after_data,
    createdAt: new Date(al.created_at).toISOString(),
  };
}

/**
 * Adapter state ⇄ tabel relasional hck_*. Bekerja di atas SqlDatabase sehingga
 * dipakai sama untuk Neon (produksi) dan PGlite (dev/test).
 */
export class NeonPostgresAdapter {
  private readonly db: SqlDatabase;

  constructor(db: SqlDatabase) {
    this.db = db;
  }

  get driver(): SqlDatabase['driver'] {
    return this.db.driver;
  }

  /** Akses SQL langsung (sumber kebenaran satu-satunya). */
  get database(): SqlDatabase {
    return this.db;
  }

  /** Pasangan tabel ⇄ baris untuk seluruh isi data (urutan tulis aman). */
  private static tableRows(state: DatabaseState): Array<[WritableTable, Array<{ id: string }>]> {
    return [
      ['hck_roles', state.roles], ['hck_users', state.users], ['hck_employees', state.employees],
      ['hck_customers', state.customers], ['hck_projects', state.projects], ['hck_house_types', state.houseTypes],
      ['hck_house_units', state.houseUnits], ['hck_leads', state.leads], ['hck_lead_activities', state.leadActivities],
      ['hck_applications', state.applications], ['hck_application_histories', state.applicationStatusHistories],
      ['hck_documents', state.documents], ['hck_surveys', state.surveys], ['hck_sales', state.sales],
      ['hck_commissions', state.commissions], ['hck_commission_payments', state.commissionPayments],
      ['hck_financial_categories', state.financialCategories], ['hck_financial_transactions', state.financialTransactions],
      ['hck_chat_conversations', state.chatConversations], ['hck_chat_messages', state.chatMessages],
      ['hck_notifications', state.notifications], ['hck_news', state.news], ['hck_faqs', state.faqs],
      ['hck_job_vacancies', state.jobVacancies], ['hck_job_applications', state.jobApplications],
      ['hck_employee_attendance', state.attendanceRecords ?? []],
      ['hck_finance_requests', state.financeRequests ?? []],
      ['hck_sales_targets', state.salesTargets ?? []],
      ['hck_website_settings', [{ id: 'default', payload: state.websiteSettings } as { id: string; payload: WebsiteSetting }]],
      ['hck_audit_logs', state.auditLogs],
    ];
  }

  /**
   * Siapkan skema. Bila database masih kosong (belum ada user), isi dari `importSource`
   * (data/db.json lama, atau seed awal). @returns true bila impor awal dilakukan.
   */
  async initialize(importSource: () => DatabaseState): Promise<boolean> {
    await this.db.exec(NEON_SCHEMA_SQL);
    const { rows } = await this.db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM hck_users');
    if (Number(rows[0]?.cnt || '0') > 0) return false;
    await this.replaceAll(importSource());
    return true;
  }

  /**
   * Ganti SELURUH isi tabel data dengan `state` secara atomik (TRUNCATE + INSERT dalam satu transaksi):
   * bila satu baris gagal, isi lama tetap utuh. Dipakai impor awal, pemulihan backup, dan test.
   * State keamanan (hck_security_records) tidak tersentuh.
   */
  async replaceAll(state: DatabaseState): Promise<void> {
    await this.db.transaction(async (client) => {
      await client.query(`TRUNCATE TABLE ${NEON_TABLES.join(', ')}`);
      for (const [table, rows] of NeonPostgresAdapter.tableRows(state)) {
        for (const row of rows) await ROW_WRITERS[table](client, row);
      }
    });
  }

  /** Riwayat audit lengkap, terbaru lebih dulu. */
  async queryAuditLogs(params: { before?: string; limit: number }): Promise<AuditLog[]> {
    const { rows } = params.before
      ? await this.db.query('SELECT * FROM hck_audit_logs WHERE created_at < $1 ORDER BY created_at DESC LIMIT $2', [params.before, params.limit])
      : await this.db.query('SELECT * FROM hck_audit_logs ORDER BY created_at DESC LIMIT $1', [params.limit]);
    return rows.map(mapAuditRow);
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}
