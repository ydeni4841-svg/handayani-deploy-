import type { SqlExecutor } from '../db/sql.ts';
import { makeId } from '../store.ts';
import {
  mapCustomerRow,
  mapLeadActivityRow,
  mapLeadRow,
  mapSurveyRow,
} from '../neon-store.ts';
import { detectDuplicateCustomer, normalizePhone, type DuplicateMatch } from '../../src/shared/domain.ts';
import type { Customer, Lead, LeadActivity, NotificationItem, Survey } from '../../src/shared/types.ts';

/**
 * Repository CRM (Tahap 2 migrasi SQL): konsumen, prospek, survei, notifikasi.
 * Semua query memakai parameter terikat; nama kolom di UPDATE dinamis berasal dari whitelist.
 */

// ---------------- Konsumen ----------------

export async function findCustomerById(db: SqlExecutor, id: string, options: { includeDeleted?: boolean } = {}): Promise<Customer | null> {
  const { rows } = await db.query(
    `SELECT * FROM hck_customers WHERE id = $1 ${options.includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    [id]
  );
  return rows[0] ? mapCustomerRow(rows[0]) : null;
}

export async function lockCustomerById(tx: SqlExecutor, id: string): Promise<Customer | null> {
  const { rows } = await tx.query('SELECT * FROM hck_customers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
  return rows[0] ? mapCustomerRow(rows[0]) : null;
}

export async function findActiveCustomerByUserId(db: SqlExecutor, userId: string): Promise<Customer | null> {
  const { rows } = await db.query(
    'SELECT * FROM hck_customers WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1',
    [userId]
  );
  return rows[0] ? mapCustomerRow(rows[0]) : null;
}

/**
 * Deteksi duplikat: SQL memilih kandidat (NIK / email / 8 digit terakhir HP sama), lalu aturan domain
 * `detectDuplicateCustomer` yang sama dengan sebelumnya memutuskan (normalisasi nomor HP identik).
 */
export async function findDuplicateCustomer(
  db: SqlExecutor,
  candidate: { nik?: string; email?: string; phone?: string },
  excludeCustomerId?: string
): Promise<DuplicateMatch | null> {
  const nik = (candidate.nik || '').trim();
  const email = (candidate.email || '').trim().toLowerCase();
  const phoneDigits = (candidate.phone || '').replace(/\D/g, '');
  if (!nik && !email && !phoneDigits) return null;
  const { rows } = await db.query(
    `SELECT * FROM hck_customers
     WHERE deleted_at IS NULL AND ($4::text IS NULL OR id <> $4)
       AND (($1 <> '' AND trim(nik) = $1)
         OR ($2 <> '' AND lower(trim(email)) = $2)
         OR (length($3) >= 6 AND right(regexp_replace(phone, '\\D', '', 'g'), 8) = right($3, 8)))
     ORDER BY created_at DESC`,
    [nik, email, phoneDigits, excludeCustomerId ?? null]
  );
  return detectDuplicateCustomer(rows.map(mapCustomerRow), candidate, excludeCustomerId);
}

/** Kolom yang boleh diubah lewat updateCustomer (camelCase domain → kolom SQL). */
const CUSTOMER_COLUMNS = {
  name: 'name',
  nik: 'nik',
  phone: 'phone',
  email: 'email',
  address: 'address',
  occupation: 'occupation',
  employmentType: 'employment_type',
  maritalStatus: 'marital_status',
  monthlyIncome: 'monthly_income',
  familyInfo: 'family_info',
  leadSource: 'lead_source',
  interestedProductId: 'interested_product_id',
  leadStatus: 'lead_status',
  notes: 'notes',
  employeeId: 'employee_id',
  deletedAt: 'deleted_at',
} as const satisfies Partial<Record<keyof Customer, string>>;

export type CustomerPatch = Partial<Pick<Customer, keyof typeof CUSTOMER_COLUMNS>>;

export async function updateCustomer(tx: SqlExecutor, id: string, patch: CustomerPatch, updatedAt: string): Promise<void> {
  const entries = Object.entries(patch).filter(([key, value]) => Object.hasOwn(CUSTOMER_COLUMNS, key) && value !== undefined);
  const sets = entries.map(([key], index) => `${CUSTOMER_COLUMNS[key as keyof typeof CUSTOMER_COLUMNS]} = $${index + 3}`);
  await tx.query(
    `UPDATE hck_customers SET ${[...sets, 'updated_at = $2'].join(', ')} WHERE id = $1`,
    [id, updatedAt, ...entries.map(([, value]) => value ?? null)]
  );
}

export interface CustomerListRow {
  customer: Customer;
  employeeName: string | null;
  username: string | null;
}

/** Daftar konsumen aktif; Pegawai hanya miliknya sendiri (filter di SQL, bukan di klien). */
export async function listCustomersForViewer(db: SqlExecutor, employeeId: string | null): Promise<CustomerListRow[]> {
  const { rows } = await db.query(
    `SELECT c.*, e.name AS joined_employee_name, u.username AS joined_username
     FROM hck_customers c
     LEFT JOIN hck_employees e ON e.id = c.employee_id
     LEFT JOIN hck_users u ON u.id = c.user_id
     WHERE c.deleted_at IS NULL AND ($1::text IS NULL OR c.employee_id = $1)
     ORDER BY c.created_at DESC`,
    [employeeId]
  );
  return rows.map((row) => ({
    customer: mapCustomerRow(row),
    employeeName: row.joined_employee_name ?? null,
    username: row.joined_username ?? null,
  }));
}

// ---------------- Prospek ----------------

export async function insertLead(tx: SqlExecutor, lead: Lead): Promise<void> {
  await tx.query(
    `INSERT INTO hck_leads (id, employee_id, project_id, house_type_id, name, phone, email, message, source, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [lead.id, lead.employeeId ?? null, lead.projectId ?? null, lead.houseTypeId ?? null, lead.name, lead.phone,
      lead.email, lead.message, lead.source, lead.status, lead.createdAt, lead.updatedAt]
  );
}

export async function lockLeadById(tx: SqlExecutor, id: string): Promise<Lead | null> {
  const { rows } = await tx.query('SELECT * FROM hck_leads WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapLeadRow(rows[0]) : null;
}

/** Admin: semua prospek. Pegawai: hanya prospek yang ditugaskan kepadanya. */
export async function listLeadsForViewer(db: SqlExecutor, viewer: { all: true } | { employeeId: string | null }): Promise<Lead[]> {
  if ('all' in viewer) {
    return (await db.query('SELECT * FROM hck_leads ORDER BY created_at DESC')).rows.map(mapLeadRow);
  }
  if (!viewer.employeeId) return [];
  return (await db.query('SELECT * FROM hck_leads WHERE employee_id = $1 ORDER BY created_at DESC', [viewer.employeeId])).rows.map(mapLeadRow);
}

/**
 * Buang prospek yang orangnya sudah punya akun konsumen (cocok email atau nomor HP dengan konsumen aktif ber-akun).
 * Berlaku untuk akun dari tombol "Tertarik", dibuat Admin, maupun registrasi mandiri di website.
 */
export async function excludeLeadsWithAccounts(db: SqlExecutor, leads: Lead[]): Promise<Lead[]> {
  if (leads.length === 0) return leads;
  const { rows } = await db.query<{ email: string | null; phone: string | null }>(
    'SELECT email, phone FROM hck_customers WHERE deleted_at IS NULL AND user_id IS NOT NULL'
  );
  const emails = new Set(rows.map((row) => (row.email || '').trim().toLowerCase()).filter(Boolean));
  const phones = new Set(rows.map((row) => normalizePhone(row.phone || '')).filter(Boolean));
  return leads.filter((lead) => {
    const email = (lead.email || '').trim().toLowerCase();
    const phone = normalizePhone(lead.phone || '');
    return !(email && emails.has(email)) && !(phone && phones.has(phone));
  });
}

export async function listLeadActivities(db: SqlExecutor, leadIds: string[]): Promise<LeadActivity[]> {
  if (leadIds.length === 0) return [];
  const { rows } = await db.query('SELECT * FROM hck_lead_activities WHERE lead_id = ANY($1::text[]) ORDER BY created_at DESC', [leadIds]);
  return rows.map(mapLeadActivityRow);
}

export async function insertLeadActivity(tx: SqlExecutor, activity: LeadActivity): Promise<void> {
  await tx.query(
    `INSERT INTO hck_lead_activities (id, lead_id, employee_id, employee_name, note, status_after, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [activity.id, activity.leadId, activity.employeeId, activity.employeeName, activity.note, activity.statusAfter, activity.createdAt]
  );
}

// ---------------- Survei ----------------

export async function insertSurvey(tx: SqlExecutor, survey: Survey): Promise<void> {
  await tx.query(
    `INSERT INTO hck_surveys (id, application_id, customer_id, employee_id, scheduled_at, location_note, customer_note, recommended_at, recommended_location_note, recommendation_note, decision_note, status, result_note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [survey.id, survey.applicationId ?? null, survey.customerId, survey.employeeId, survey.scheduledAt, survey.locationNote,
      survey.customerNote ?? '', survey.recommendedAt ?? null, survey.recommendedLocationNote ?? null,
      survey.recommendationNote ?? '', survey.decisionNote ?? null, survey.status, survey.resultNote, survey.createdAt, survey.updatedAt]
  );
}

export async function lockSurveyById(tx: SqlExecutor, id: string): Promise<Survey | null> {
  const { rows } = await tx.query('SELECT * FROM hck_surveys WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapSurveyRow(rows[0]) : null;
}

const SURVEY_COLUMNS = {
  applicationId: 'application_id',
  employeeId: 'employee_id',
  scheduledAt: 'scheduled_at',
  locationNote: 'location_note',
  recommendedAt: 'recommended_at',
  recommendedLocationNote: 'recommended_location_note',
  recommendationNote: 'recommendation_note',
  decisionNote: 'decision_note',
  status: 'status',
} as const satisfies Partial<Record<keyof Survey, string>>;

export async function updateSurvey(
  tx: SqlExecutor,
  id: string,
  patch: Partial<Pick<Survey, keyof typeof SURVEY_COLUMNS>>,
  updatedAt: string
): Promise<void> {
  const entries = Object.entries(patch).filter(([key, value]) => Object.hasOwn(SURVEY_COLUMNS, key) && value !== undefined);
  const sets = entries.map(([key], index) => `${SURVEY_COLUMNS[key as keyof typeof SURVEY_COLUMNS]} = $${index + 3}`);
  await tx.query(
    `UPDATE hck_surveys SET ${[...sets, 'updated_at = $2'].join(', ')} WHERE id = $1`,
    [id, updatedAt, ...entries.map(([, value]) => value)]
  );
}

export async function hasPendingSurvey(db: SqlExecutor, customerId: string): Promise<boolean> {
  const { rows } = await db.query(
    "SELECT 1 FROM hck_surveys WHERE customer_id = $1 AND status IN ('MENUNGGU_PEGAWAI', 'MENUNGGU_KONSUMEN') LIMIT 1",
    [customerId]
  );
  return rows.length > 0;
}

// ---------------- Notifikasi ----------------

export interface NotificationDraft {
  userId: string;
  title: string;
  message: string;
  category: NotificationItem['category'];
  link: string;
  createdAt: string;
}

/** Menyisipkan notifikasi dan mengembalikan id-nya. */
export async function insertNotifications(tx: SqlExecutor, drafts: NotificationDraft[]): Promise<string[]> {
  const ids: string[] = [];
  for (const draft of drafts) {
    const id = makeId('notif');
    await tx.query(
      `INSERT INTO hck_notifications (id, user_id, title, message, category, is_read, link, created_at)
       VALUES ($1, $2, $3, $4, $5, false, $6, $7)`,
      [id, draft.userId, draft.title, draft.message, draft.category, draft.link, draft.createdAt]
    );
    ids.push(id);
  }
  return ids;
}

/** Penerima notifikasi pengajuan/survei: akun konsumen, akun Marketing PJ, dan semua Admin aktif. */
export async function stakeholderUserIds(
  db: SqlExecutor,
  params: { customerId: string; employeeId: string; excludeUserId?: string }
): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT user_id FROM hck_customers WHERE id = $1 AND user_id IS NOT NULL
     UNION SELECT user_id FROM hck_employees WHERE id = $2
     UNION SELECT id FROM hck_users WHERE role = 'ADMIN' AND is_active`,
    [params.customerId, params.employeeId]
  );
  return [...new Set(rows.map((row) => String(row.user_id)))].filter((id) => id && id !== params.excludeUserId);
}
