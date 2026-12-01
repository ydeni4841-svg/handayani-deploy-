import crypto from 'node:crypto';
import type { SqlExecutor } from '../db/sql.ts';
import { mapAuditRow, mapCustomerRow, mapEmployeeRow, mapUserRow } from '../neon-store.ts';
import { canAuthenticateUser } from '../../src/shared/domain.ts';
import type {
  AuditLog,
  ChatConversation,
  Customer,
  Employee,
  RoleName,
  UserAccount,
} from '../../src/shared/types.ts';

/**
 * Repository akun & autentikasi (Tahap 1 migrasi SQL).
 * Semua fungsi menerima SqlExecutor sehingga bisa dipakai di luar maupun di dalam transaksi.
 * Pencarian username/email tidak membedakan huruf besar-kecil (didukung indeks lower()).
 */

export async function findUserById(db: SqlExecutor, id: string): Promise<UserAccount | null> {
  const { rows } = await db.query('SELECT * FROM hck_users WHERE id = $1', [id]);
  return rows[0] ? mapUserRow(rows[0]) : null;
}

/** Mengunci baris user sampai transaksi selesai (mencegah dua perubahan password bersamaan). */
export async function lockUserById(tx: SqlExecutor, id: string): Promise<UserAccount | null> {
  const { rows } = await tx.query('SELECT * FROM hck_users WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function findUserByLoginIdentifier(db: SqlExecutor, identifier: string): Promise<UserAccount | null> {
  const value = identifier.trim().toLowerCase();
  const { rows } = await db.query(
    // Email lebih diutamakan bila ada user lain yang memakai string sama sebagai username.
    `SELECT * FROM hck_users WHERE lower(email) = $1 OR lower(username) = $1
     ORDER BY (lower(email) = $1) DESC, created_at ASC LIMIT 1`,
    [value]
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function findUserByEmail(db: SqlExecutor, email: string): Promise<UserAccount | null> {
  const { rows } = await db.query('SELECT * FROM hck_users WHERE lower(email) = $1 ORDER BY created_at ASC LIMIT 1', [email.trim().toLowerCase()]);
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function findUserByFirebaseUid(db: SqlExecutor, uid: string): Promise<UserAccount | null> {
  const { rows } = await db.query('SELECT * FROM hck_users WHERE firebase_uid = $1 LIMIT 1', [uid]);
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function isUsernameTaken(db: SqlExecutor, username: string): Promise<boolean> {
  const { rows } = await db.query('SELECT 1 FROM hck_users WHERE lower(username) = $1 LIMIT 1', [username.trim().toLowerCase()]);
  return rows.length > 0;
}

/** true bila username atau email sudah dipakai akun lain (opsional mengecualikan satu akun). */
export async function hasConflictingAccount(
  db: SqlExecutor,
  params: { username?: string; email?: string; excludeUserId?: string }
): Promise<boolean> {
  const username = params.username?.trim().toLowerCase() || null;
  const email = params.email?.trim().toLowerCase() || null;
  const { rows } = await db.query(
    `SELECT 1 FROM hck_users
     WHERE ($3::text IS NULL OR id <> $3)
       AND (($1::text IS NOT NULL AND (lower(username) = $1 OR lower(email) = $1))
         OR ($2::text IS NOT NULL AND (lower(email) = $2 OR lower(username) = $2)))
     LIMIT 1`,
    [username, email, params.excludeUserId ?? null]
  );
  return rows.length > 0;
}

export async function findCustomerByUserId(db: SqlExecutor, userId: string): Promise<Customer | null> {
  // Profil aktif diutamakan; bila semua terhapus, kembalikan yang terbaru (untuk menolak login).
  const { rows } = await db.query(
    'SELECT * FROM hck_customers WHERE user_id = $1 ORDER BY (deleted_at IS NULL) DESC, created_at DESC LIMIT 1',
    [userId]
  );
  return rows[0] ? mapCustomerRow(rows[0]) : null;
}

export async function findEmployeeByUserId(db: SqlExecutor, userId: string): Promise<Employee | null> {
  const { rows } = await db.query('SELECT * FROM hck_employees WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1', [userId]);
  return rows[0] ? mapEmployeeRow(rows[0]) : null;
}

export async function findEmployeeById(db: SqlExecutor, id: string): Promise<Employee | null> {
  const { rows } = await db.query('SELECT * FROM hck_employees WHERE id = $1', [id]);
  return rows[0] ? mapEmployeeRow(rows[0]) : null;
}

export async function getRolePermissions(db: SqlExecutor, role: RoleName): Promise<string[]> {
  const { rows } = await db.query('SELECT permissions FROM hck_roles WHERE id = $1', [role]);
  const permissions = rows[0]?.permissions;
  return Array.isArray(permissions) ? permissions : [];
}

/** Aturan login yang sama dengan sebelumnya: konsumen wajib punya profil yang belum dihapus. */
export async function isAccountAvailableForAuthentication(db: SqlExecutor, user: UserAccount): Promise<boolean> {
  const customer = user.role === 'KONSUMEN' ? await findCustomerByUserId(db, user.id) : null;
  return canAuthenticateUser(user, customer ?? undefined);
}

export async function insertUser(tx: SqlExecutor, user: UserAccount): Promise<void> {
  await tx.query(
    `INSERT INTO hck_users (id, username, email, name, nickname, whatsapp_number, tiktok_url, instagram_url, facebook_url, role, password_hash, is_active, firebase_uid, profile_photo_storage_key, sessions_valid_after, created_at, updated_at, email_verified, pending_email)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [
      user.id, user.username, user.email, user.name, user.nickname ?? null, user.whatsappNumber ?? null,
      user.tiktokUrl ?? null, user.instagramUrl ?? null, user.facebookUrl ?? null, user.role,
      user.passwordHash ?? null, user.isActive, user.firebaseUid ?? null, user.profilePhotoStorageKey ?? null,
      user.sessionsValidAfter ?? null, user.createdAt, user.updatedAt, user.emailVerified ?? true, user.pendingEmail ?? null,
    ]
  );
}

export async function insertEmployee(tx: SqlExecutor, employee: Employee): Promise<void> {
  await tx.query(
    `INSERT INTO hck_employees (id, user_id, name, email, phone, position, target_monthly_units, target_monthly_revenue, commission_rate_percent, is_active, created_at, updated_at, permissions)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)`,
    [
      employee.id, employee.userId, employee.name, employee.email, employee.phone, employee.position,
      employee.targetMonthlyUnits, employee.targetMonthlyRevenue, employee.commissionRatePercent,
      employee.isActive, employee.createdAt, employee.updatedAt,
      employee.permissions ? JSON.stringify(employee.permissions) : null,
    ]
  );
}

export async function insertCustomer(tx: SqlExecutor, customer: Customer): Promise<void> {
  await tx.query(
    `INSERT INTO hck_customers (id, user_id, employee_id, name, nik, phone, email, address, occupation, employment_type, marital_status, monthly_income, family_info, lead_source, interested_product_id, lead_status, notes, deleted_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
    [
      customer.id, customer.userId ?? null, customer.employeeId, customer.name, customer.nik, customer.phone,
      customer.email, customer.address, customer.occupation, customer.employmentType ?? null,
      customer.maritalStatus ?? null, customer.monthlyIncome, customer.familyInfo, customer.leadSource,
      customer.interestedProductId ?? null, customer.leadStatus, customer.notes, customer.deletedAt ?? null,
      customer.createdAt, customer.updatedAt,
    ]
  );
}

export async function insertConversation(tx: SqlExecutor, conversation: ChatConversation): Promise<void> {
  await tx.query(
    `INSERT INTO hck_chat_conversations (id, customer_id, employee_id, customer_name, employee_name, last_message_at, last_message_preview)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      conversation.id, conversation.customerId, conversation.employeeId, conversation.customerName,
      conversation.employeeName, conversation.lastMessageAt, conversation.lastMessagePreview,
    ]
  );
}

export interface AuditInput {
  actorUserId: string;
  actorName: string;
  actorRole: RoleName | 'PUBLIC';
  action: string;
  entity: string;
  entityId: string;
  ipAddress: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
}

/** Audit ditulis di transaksi yang sama dengan perubahannya: keduanya tersimpan atau keduanya batal. */
export async function insertAudit(tx: SqlExecutor, input: AuditInput): Promise<AuditLog> {
  const { rows } = await tx.query(
    `INSERT INTO hck_audit_logs (id, actor_user_id, actor_name, actor_role, action, entity, entity_id, ip_address, before_data, after_data, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)
     RETURNING *`,
    [
      `audit-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      input.actorUserId, input.actorName, input.actorRole, input.action, input.entity, input.entityId,
      input.ipAddress,
      input.beforeData ? JSON.stringify(input.beforeData) : null,
      input.afterData ? JSON.stringify(input.afterData) : null,
      new Date().toISOString(),
    ]
  );
  return mapAuditRow(rows[0]);
}

/** Kode error PostgreSQL untuk pelanggaran UNIQUE (mis. dua pendaftaran bersamaan). */
export function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23505');
}
