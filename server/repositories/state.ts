import type { SqlExecutor } from '../db/sql.ts';
import type { DatabaseState } from '../store.ts';
import { readWebsiteSettings, selectRows, type MappedTable } from '../neon-store.ts';

/**
 * Tahap 5b: membaca sebagian (atau seluruh) data langsung dari SQL dalam bentuk `DatabaseState`, sehingga
 * logika agregasi yang sudah teruji (dashboard, laporan, backup) tetap dipakai apa adanya tetapi kini
 * selalu segar dan konsisten antar-instance. Urutan baris sama dengan pemuatan awal (loadState).
 */

export type ListKey = Exclude<keyof DatabaseState, 'websiteSettings'>;

export const STATE_TABLES: Record<ListKey, { table: MappedTable; orderBy?: string; limit?: number }> = {
  roles: { table: 'hck_roles' },
  users: { table: 'hck_users', orderBy: 'created_at ASC' },
  employees: { table: 'hck_employees', orderBy: 'created_at ASC' },
  attendanceRecords: { table: 'hck_employee_attendance', orderBy: 'attendance_date DESC' },
  customers: { table: 'hck_customers', orderBy: 'created_at DESC' },
  projects: { table: 'hck_projects', orderBy: 'created_at ASC' },
  houseTypes: { table: 'hck_house_types', orderBy: 'created_at ASC' },
  houseUnits: { table: 'hck_house_units', orderBy: 'created_at ASC' },
  leads: { table: 'hck_leads', orderBy: 'created_at DESC' },
  leadActivities: { table: 'hck_lead_activities', orderBy: 'created_at DESC' },
  applications: { table: 'hck_applications', orderBy: 'created_at DESC' },
  applicationStatusHistories: { table: 'hck_application_histories', orderBy: 'created_at DESC' },
  documents: { table: 'hck_documents', orderBy: 'created_at DESC' },
  surveys: { table: 'hck_surveys', orderBy: 'created_at DESC' },
  sales: { table: 'hck_sales', orderBy: 'created_at DESC' },
  commissions: { table: 'hck_commissions', orderBy: 'created_at DESC' },
  commissionPayments: { table: 'hck_commission_payments', orderBy: 'created_at DESC' },
  financialCategories: { table: 'hck_financial_categories' },
  financialTransactions: { table: 'hck_financial_transactions', orderBy: 'created_at DESC' },
  financeRequests: { table: 'hck_finance_requests', orderBy: 'created_at DESC' },
  salesTargets: { table: 'hck_sales_targets', orderBy: 'period DESC' },
  chatConversations: { table: 'hck_chat_conversations', orderBy: 'last_message_at DESC' },
  chatMessages: { table: 'hck_chat_messages', orderBy: 'created_at ASC' },
  notifications: { table: 'hck_notifications', orderBy: 'created_at DESC' },
  news: { table: 'hck_news', orderBy: 'created_at DESC' },
  faqs: { table: 'hck_faqs', orderBy: 'sort_order ASC' },
  jobVacancies: { table: 'hck_job_vacancies', orderBy: 'created_at DESC' },
  jobApplications: { table: 'hck_job_applications', orderBy: 'created_at DESC' },
  // Dashboard hanya menampilkan aktivitas terbaru; riwayat lengkap lewat /admin/audit-logs.
  auditLogs: { table: 'hck_audit_logs', orderBy: 'created_at DESC', limit: 1000 },
};

export const ALL_STATE_KEYS = [...Object.keys(STATE_TABLES), 'websiteSettings'] as Array<keyof DatabaseState>;

/**
 * Muat tabel-tabel yang diminta. Kunci yang tidak diminta bernilai array kosong (atau settings null)
 * sehingga pemanggil yang lupa meminta tabel akan terlihat jelas di test, bukan diam-diam memakai data basi.
 */
export async function readState(
  db: SqlExecutor,
  keys: Array<keyof DatabaseState>,
  options: { fullAuditLog?: boolean } = {}
): Promise<DatabaseState> {
  const wanted = new Set(keys);
  const entries = await Promise.all(
    (Object.keys(STATE_TABLES) as ListKey[]).map(async (key) => {
      if (!wanted.has(key)) return [key, []] as const;
      const { table, orderBy, limit } = STATE_TABLES[key];
      // Backup memuat SELURUH riwayat audit; dashboard cukup 1.000 terbaru.
      return [key, await selectRows(db, table, { orderBy, limit: key === 'auditLogs' && options.fullAuditLog ? undefined : limit })] as const;
    })
  );
  const websiteSettings = wanted.has('websiteSettings') ? await readWebsiteSettings(db) : null;
  return { ...Object.fromEntries(entries), websiteSettings } as unknown as DatabaseState;
}
