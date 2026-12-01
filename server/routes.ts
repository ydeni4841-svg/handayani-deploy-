import { realtimeChangeTracker, registerRealtimeRoutes } from './realtime.ts';
import { registerAppVersionRoute } from './app-version.ts';
import { registerAuthVerificationRoutes } from './routes/auth-verification.ts';
import { raiseSecurityAlert } from './security-alerts.ts';
import express from 'express';
import { withDownPaymentStatus } from './repositories/down-payment.ts';
import { dbStore } from './store.ts';
import type { DatabaseState } from './store.ts';
import {
  configureSecurityStorage,
  consumePublicRateLimit,
  getClientIp,
  requireAuth,
  requireRole,
  verifyPassword,
  type AuthedRequest,
} from './security.ts';
import { storageAdapter } from './storage.ts';
import { toSafeUser } from './presenters.ts';
import { registerAccountRoutes } from './routes/accounts.ts';
import { registerCrmRoutes } from './routes/crm.ts';
import { registerApplicationRoutes } from './routes/applications.ts';
import { registerWorkflowRoutes } from './routes/workflow.ts';
import { registerFinanceRoutes } from './routes/finance.ts';
import { registerFinanceRequestRoutes } from './routes/finance-requests.ts';
import { registerCatalogRoutes } from './routes/catalog.ts';
import { registerAttendanceRoutes } from './routes/attendance.ts';
import { registerFaceAttendanceRoutes } from './routes/face-attendance.ts';
import { registerChatRoutes } from './routes/chat.ts';
import { registerCmsRoutes } from './routes/cms.ts';
import { recordAuditSql, registerStaffRoutes } from './routes/staff.ts';
import { runSqlRead } from './routes/sql-runner.ts';
import { createSqlSecurityStorage } from './security-sql.ts';
import { handle } from './routes/http.ts';
import { ALL_STATE_KEYS, readState } from './repositories/state.ts';
import { selectRows } from './neon-store.ts';
import { findCustomerByUserId, findEmployeeById, findEmployeeByUserId, findUserById } from './repositories/accounts.ts';
import { findCustomerById } from './repositories/crm.ts';
import { findApplicationById } from './repositories/applications.ts';
import type { SqlExecutor } from './db/sql.ts';
import { isValidSchedule, parseOptionalNumber } from './routes/shared.ts';
import { ADMIN_PERMISSION_KEYS, resolveEffectivePermissions } from '../src/shared/permissions.ts';
import type { NextFunction, RequestHandler } from 'express';
import {
  canEmployeeAccessCustomerDetail,
  computeFinancialSummary,
  filterAvailableCatalog,
  isEligiblePj,
  currentSalesPeriod,
  effectiveSalesTarget,
  salesAchievementPct,
  salesInPeriod,
} from '../src/shared/domain.ts';
import type {
  RoleName,
} from '../src/shared/types.ts';


/** Mencegah CSV/Excel formula injection (=, +, -, @, tab, CR) pada laporan yang diekspor. */
export function sanitizeCsvCell(value: unknown): string {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Snapshot backup tanpa rahasia autentikasi (hash password & penanda pencabutan sesi). */
export function buildRedactedBackup(state: DatabaseState): DatabaseState {
  const copy = structuredClone(state);
  copy.users = copy.users.map(({ passwordHash: _hash, sessionsValidAfter: _revoked, ...user }) => user);
  return copy;
}

/** Izin efektif pengguna: Admin selalu penuh, Pegawai memakai izin khusus atau default role PEGAWAI. */
/** Izin efektif langsung dari SQL: izin role + izin khusus pegawai (bila ada). */
export async function readEffectivePermissions(db: SqlExecutor, userId: string, role: RoleName): Promise<string[]> {
  const [roleRow] = await selectRows(db, 'hck_roles', { where: 'id = $1', params: [role] });
  const employee = role === 'PEGAWAI' ? await findEmployeeByUserId(db, userId) : null;
  return resolveEffectivePermissions(role, roleRow?.permissions || [], employee?.permissions);
}

export function getEffectivePermissions(state: DatabaseState, userId: string, role: RoleName): string[] {
  const employee = role === 'PEGAWAI' ? state.employees.find((entry) => entry.userId === userId) : undefined;
  return resolveEffectivePermissions(role, state.roles.find((entry) => entry.id === role)?.permissions || [], employee?.permissions);
}

/**
 * Pegawai yang diberi salah satu izin Admin bertindak sebagai Admin untuk request ini saja.
 * '*' berarti izin Admin apa pun. Audit log tetap mencatat role asli melalui delegatedFrom.
 */
function elevateFor(...permissions: string[]): RequestHandler {
  return async (req: AuthedRequest, res, next: NextFunction) => {
    const session = req.session;
    if (session?.role === 'PEGAWAI') {
      let granted: string[];
      try {
        granted = await runSqlRead((db) => readEffectivePermissions(db, session.userId, 'PEGAWAI'));
      } catch (error) {
        // Gagal membaca izin → tolak (fail-closed), jangan diloloskan sebagai Admin.
        console.error('[PermissionReadError]', error instanceof Error ? error.message : error);
        return res.status(503).json({ error: 'Hak akses sedang tidak dapat diperiksa. Coba lagi sebentar.' });
      }
      const wanted = permissions.includes('*') ? ADMIN_PERMISSION_KEYS : permissions;
      if (wanted.some((permission) => granted.includes(permission))) {
        req.session = { ...session, role: 'ADMIN', delegatedFrom: 'PEGAWAI' };
      }
    }
    return next();
  };
}

function requireAdminPermission(...permissions: string[]): RequestHandler[] {
  return [elevateFor(...permissions), requireRole(['ADMIN']) as RequestHandler];
}

/** Menolak pegawai (yang tidak sedang bertindak sebagai Admin) bila izin pegawai tersebut dicabut. */
function requirePegawaiPermission(permission: string): RequestHandler {
  return async (req: AuthedRequest, res, next: NextFunction) => {
    const session = req.session;
    if (session?.role !== 'PEGAWAI') return next();
    let granted: string[];
    try {
      granted = await runSqlRead((db) => readEffectivePermissions(db, session.userId, 'PEGAWAI'));
    } catch (error) {
      console.error('[PermissionReadError]', error instanceof Error ? error.message : error);
      return res.status(503).json({ error: 'Hak akses sedang tidak dapat diperiksa. Coba lagi sebentar.' });
    }
    if (!granted.includes(permission)) {
      return res.status(403).json({ error: 'Akses ditolak: izin untuk fitur ini belum diberikan oleh Admin.' });
    }
    return next();
  };
}

export function createApiRouter() {
  const router = express.Router();
  // State keamanan (logout, brute-force, rate limit, kode reset) disimpan di SQL: konsisten antar-instance.
  configureSecurityStorage(createSqlSecurityStorage());
  // Pembaruan real-time: request tulis yang berhasil memberi sinyal ke browser yang berlangganan (SSE).
  router.use(realtimeChangeTracker);
  registerRealtimeRoutes(router);

  // ================= PUBLIC =================
  registerAppVersionRoute(router);
  router.get('/public/media/:folder/:file', async (req, res) => {
    if (
      req.params.folder !== 'website-images' ||
      !/^\d+_[a-f0-9]{16}\.(jpg|png)$/i.test(req.params.file)
    ) {
      return res.status(404).end();
    }
    try {
      const file = await storageAdapter.readPublicImage(`${req.params.folder}/${req.params.file}`);
      if (!file) return res.status(404).end();
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type(file.mimeType).send(file.buffer);
    } catch (error) {
      console.error('[PublicImageReadError]', error instanceof Error ? error.message : error);
      res.status(500).end();
    }
  });

  router.get('/public/bootstrap', handle(async (_req, res) => {
    const state = await runSqlRead((db) => readState(db, ['faqs', 'houseTypes', 'houseUnits', 'jobVacancies', 'news', 'projects', 'websiteSettings']));
    // Publik hanya melihat blok TERSEDIA dan tipe yang masih punya stok (blok dipesan/terjual = habis).
    const catalog = filterAvailableCatalog(state.houseTypes, state.houseUnits);
    res.json({
      websiteSettings: state.websiteSettings,
      projects: state.projects,
      houseTypes: catalog.houseTypes,
      houseUnits: catalog.houseUnits,
      news: state.news.filter((n) => n.published),
      faqs: [...state.faqs].sort((a, b) => a.order - b.order),
      jobVacancies: state.jobVacancies.filter((j) => j.isOpen),
    });
  }));

  router.get('/public/marketing-employees', handle(async (_req, res) => {
    const employees = (await runSqlRead((db) => selectRows(db, 'hck_employees', { orderBy: 'created_at ASC' })))
      .filter(isEligiblePj)
      .map(({ id, name, position }) => ({ id, name, position }));
    res.json({ employees });
  }));

  // Lamaran kerja publik dipindahkan ke server/routes/cms.ts (SQL, Tahap 5a).

  // ================= AUTH & AKUN (Tahap 1: SQL langsung) =================
  registerAccountRoutes(router, { requireAdminPermission, requirePegawaiPermission });
  // MFA kode email, verifikasi email pendaftaran, konfirmasi email baru (audit SEC-006/013).
  registerAuthVerificationRoutes(router);

  // ================= KONSUMEN, PROSPEK & SURVEI (Tahap 2: SQL langsung) =================
  registerCrmRoutes(router, { elevateFor, requireAdminPermission, requirePegawaiPermission, isValidSchedule, parseOptionalNumber });

  // ================= PENGAJUAN & DOKUMEN KONSUMEN (Tahap 3: SQL langsung) =================
  registerApplicationRoutes(router, { requireAdminPermission, requirePegawaiPermission });

  // ================= WORKFLOW REVIEW, SLIK, DOKUMEN & SUBMIT (Tahap 3: SQL langsung) =================
  registerWorkflowRoutes(router, { elevateFor, requireAdminPermission, requirePegawaiPermission });

  // ================= PENJUALAN, KOMISI & KEUANGAN (Tahap 4: SQL langsung) =================
  registerFinanceRoutes(router, { requireAdminPermission });

  // ================= PENGAJUAN KEUANGAN PEGAWAI =================
  registerFinanceRequestRoutes(router, { elevateFor, requireAdminPermission, requirePegawaiPermission });

  // ================= KATALOG PRODUK (Tahap 5a: SQL langsung) =================
  registerCatalogRoutes(router, { requireAdminPermission });

  // ================= ABSENSI (Tahap 5a: SQL langsung) =================
  registerAttendanceRoutes(router, { elevateFor, requireAdminPermission });
  registerFaceAttendanceRoutes(router, { elevateFor, requireAdminPermission });

  // ================= CHAT & NOTIFIKASI DIBACA (Tahap 5a: SQL langsung) =================
  registerChatRoutes(router, { requirePegawaiPermission });

  // ================= KONTEN WEBSITE & HAK AKSES ROLE (Tahap 5a: SQL langsung) =================
  registerCmsRoutes(router, { requireAdminPermission });

  // ================= DATA PEGAWAI & FOTO PROFIL (Tahap 5a: SQL langsung) =================
  registerStaffRoutes(router, { requireAdminPermission });

  router.get('/users/:id/photo', requireAuth, elevateFor('manage_customers', 'manage_applications', 'manage_employees', 'manage_users'), handle(async (req, res) => {
    // Query tertarget (dipanggil per avatar): hanya baris yang relevan, bukan seluruh tabel.
    const { targetUser, allowed } = await runSqlRead(async (db) => {
      const target = await findUserById(db, req.params.id);
      if (!target?.profilePhotoStorageKey) return { targetUser: null, allowed: false };
      const role = req.session!.role;
      if (role === 'ADMIN' || target.id === req.session!.userId) return { targetUser: target, allowed: true };
      const viewerEmployee = role === 'PEGAWAI' ? await findEmployeeByUserId(db, req.session!.userId) : null;
      // Marketing PJ boleh melihat foto konsumen yang menjadi tanggung jawabnya.
      if (viewerEmployee) {
        const { rows } = await db.query(
          'SELECT 1 FROM hck_customers WHERE user_id = $1 AND employee_id = $2 AND deleted_at IS NULL LIMIT 1',
          [target.id, viewerEmployee.id]
        );
        if (rows.length > 0) return { targetUser: target, allowed: true };
      }
      // Peserta chat boleh melihat foto lawan bicara (peserta percakapan atau pengirim pesan di dalamnya).
      const viewerCustomer = role === 'KONSUMEN' ? await findCustomerByUserId(db, req.session!.userId) : null;
      const viewerCondition = viewerEmployee ? 'c.employee_id = $2' : viewerCustomer && !viewerCustomer.deletedAt ? 'c.customer_id = $2' : null;
      if (!viewerCondition) return { targetUser: target, allowed: false };
      const { rows } = await db.query(
        `SELECT 1 FROM hck_chat_conversations c
         WHERE ${viewerCondition}
           AND (c.employee_id IN (SELECT id FROM hck_employees WHERE user_id = $1)
             OR c.customer_id IN (SELECT id FROM hck_customers WHERE user_id = $1)
             OR EXISTS (SELECT 1 FROM hck_chat_messages m WHERE m.conversation_id = c.id AND m.sender_user_id = $1))
         LIMIT 1`,
        [target.id, viewerEmployee?.id ?? viewerCustomer!.id]
      );
      return { targetUser: target, allowed: rows.length > 0 };
    });
    if (!targetUser?.profilePhotoStorageKey) {
      return res.status(404).json({ error: 'Foto profil tidak ditemukan.' });
    }
    if (!allowed) return res.status(403).json({ error: 'Akses foto profil ditolak.' });

    try {
      const file = await storageAdapter.readPrivateFile(targetUser.profilePhotoStorageKey);
      if (!file) return res.status(404).json({ error: 'Berkas foto profil tidak ditemukan.' });
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type(file.mimeType).send(file.buffer);
    } catch (error) {
      console.error('[ProfilePhotoReadError]', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'Gagal memuat foto profil.' });
    }
  }));

  // Foto profil akun sendiri dipindahkan ke server/routes/staff.ts (SQL, Tahap 5a).

  // ================= KONSUMEN PORTAL =================
  // Tandai notifikasi dibaca dipindahkan ke server/routes/chat.ts (SQL, Tahap 5a).

  // Secure private document download / preview
  router.get('/documents/:id/file', requireAuth, elevateFor('manage_customers', 'manage_applications'), handle(async (req, res) => {
    const { docRecord, customer, emp, application } = await runSqlRead(async (db) => {
      const [document] = await selectRows(db, 'hck_documents', { where: 'id = $1', params: [req.params.id] });
      if (!document) return { docRecord: null, customer: null, emp: null, application: null };
      const owner = await findCustomerById(db, document.customerId, { includeDeleted: true });
      const linked = document.applicationId ? await findApplicationById(db, document.applicationId) : null;
      return {
        docRecord: document,
        customer: owner,
        emp: await findEmployeeByUserId(db, req.session!.userId),
        application: linked && linked.customerId === document.customerId ? linked : null,
      };
    });
    if (!docRecord) return res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
    if (!customer) return res.status(404).json({ error: 'Pemilik dokumen tidak ditemukan.' });
    const allowed = canEmployeeAccessCustomerDetail(
      req.session!.role,
      emp?.id,
      customer,
      req.session!.userId
    ) || (
      req.session!.role === 'PEGAWAI'
      && !customer.deletedAt
      && Boolean(emp && application?.employeeId === emp.id)
    );
    if (!allowed) {
      return res.status(403).json({ error: 'Akses dokumen ditolak.' });
    }

    // ?download=1 → unduh sebagai lampiran; hanya untuk Admin & Pegawai (Marketing PJ).
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    if (wantsDownload && req.session!.role !== 'ADMIN' && req.session!.role !== 'PEGAWAI') {
      return res.status(403).json({ error: 'Fitur download dokumen hanya tersedia untuk Admin dan Pegawai.' });
    }

    const file = await storageAdapter.readPrivateFile(docRecord.storageKey);
    if (!file) return res.status(404).json({ error: 'Berkas fisik tidak tersedia.' });

    const safeName = docRecord.originalName.replace(/["\\\r\n]/g, '').trim() || 'dokumen';
    const asciiName = safeName.replace(/[^\x20-\x7e]/g, '_');
    if (wantsDownload) {
      await recordAuditSql(req, {
        action: 'DOWNLOAD_DOCUMENT',
        entity: 'DocumentRecord',
        entityId: docRecord.id,
        afterData: { category: docRecord.category, originalName: docRecord.originalName, applicationId: docRecord.applicationId },
      });
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${wantsDownload ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  }));

  // ================= PEGAWAI PORTAL =================
  router.get('/pegawai/overview', requireAuth, requireRole(['PEGAWAI', 'ADMIN']), handle(async (req, res) => {
    const state = await runSqlRead((db) => readState(db, ['applicationStatusHistories', 'applications', 'commissions', 'customers', 'documents', 'employees', 'houseTypes', 'houseUnits', 'leadActivities', 'leads', 'notifications', 'projects', 'roles', 'sales', 'salesTargets', 'surveys']));
    const employee = state.employees.find((e) => e.userId === req.session!.userId) || state.employees[0];
    if (!employee) return res.status(404).json({ error: 'Data pegawai tidak ditemukan.' });

    // Data disaring sesuai izin pegawai yang login (Admin selalu penuh).
    const granted = getEffectivePermissions(state, req.session!.userId, req.session!.role);
    const canCustomers = granted.includes('view_own_customers');
    const canLeads = granted.includes('manage_own_leads');
    const canSales = granted.includes('view_own_sales');
    const canCommissions = granted.includes('view_own_commissions');
    const ownCustomers = canCustomers ? state.customers.filter((c) => !c.deletedAt && c.employeeId === employee.id) : [];
    const ownLeads = canLeads ? state.leads.filter((l) => l.employeeId === employee.id) : [];
    const ownSales = canSales ? state.sales.filter((s) => s.employeeId === employee.id && s.status !== 'DIBATALKAN') : [];
    const ownCommissions = canCommissions ? state.commissions.filter((c) => c.employeeId === employee.id) : [];
    const totalSalesRevenue = ownSales.reduce((acc, s) => acc + s.dealPrice, 0);
    const verifiedCommission = ownCommissions
      .filter((c) => c.status === 'DISETUJUI' || c.status === 'DIBAYARKAN')
      .reduce((acc, c) => acc + c.amount, 0);
    const pendingCommission = ownCommissions
      .filter((c) => c.status === 'MENUNGGU_VERIFIKASI')
      .reduce((acc, c) => acc + c.amount, 0);

    // Target & capaian bulan berjalan (waktu Jakarta): penjualan dihitung pada bulan tanggal penjualannya.
    const salesPeriod = currentSalesPeriod();
    const monthSales = salesInPeriod(ownSales, employee.id, salesPeriod);
    const monthTarget = effectiveSalesTarget(state.salesTargets, employee, salesPeriod);
    const achievementPct = salesAchievementPct(monthSales.length, monthTarget.targetUnits) ?? 0;

    const activities = canLeads ? state.leadActivities
      .filter((a) => a.employeeId === employee.id)
      .slice(0, 10) : [];
    const ownCustomerIds = new Set(ownCustomers.map((customer) => customer.id));
    const ownApplications = canCustomers ? state.applications.filter((application) => application.employeeId === employee.id) : [];
    const ownApplicationIds = new Set(ownApplications.map((application) => application.id));

    res.json({
      employee,
      permissions: granted,
      metrics: {
        totalLeads: ownLeads.length,
        newCustomers: ownCustomers.length,
        salesPeriod,
        /** Unit terjual bulan berjalan. */
        salesCount: monthSales.length,
        /** Nilai penjualan bulan berjalan. */
        monthSalesRevenue: monthSales.reduce((acc, sale) => acc + sale.dealPrice, 0),
        /** Seluruh penjualan aktif (sepanjang waktu). */
        totalSalesCount: ownSales.length,
        totalSalesRevenue,
        targetMonthlyUnits: monthTarget.targetUnits,
        achievementPct,
        verifiedCommission,
        pendingCommission,
      },
      activities,
      ownSales,
      ownCommissions,
      customers: ownCustomers,
      applications: await runSqlRead((db) => withDownPaymentStatus(db, ownApplications)),
      applicationHistories: state.applicationStatusHistories.filter((history) => ownApplicationIds.has(history.applicationId)),
      documents: state.documents.filter((document) => ownCustomerIds.has(document.customerId)),
      surveys: canCustomers ? state.surveys.filter((survey) => survey.employeeId === employee.id) : [],
      notifications: state.notifications.filter((notification) => notification.userId === req.session!.userId),
      projects: state.projects,
      houseTypes: state.houseTypes,
      houseUnits: state.houseUnits,
    });
  }));

  // Absensi pegawai dipindahkan ke server/routes/attendance.ts (SQL, Tahap 5a).

  // Chat internal dipindahkan ke server/routes/chat.ts (SQL, Tahap 5a).

  router.get('/admin/overview', requireAuth, ...requireAdminPermission('*'), handle(async (req, res) => {
    const state = await runSqlRead((db) => readState(db, ['applicationStatusHistories', 'applications', 'auditLogs', 'commissionPayments', 'commissions', 'customers', 'documents', 'employees', 'faqs', 'financeRequests', 'financialCategories', 'financialTransactions', 'houseTypes', 'houseUnits', 'jobApplications', 'jobVacancies', 'leads', 'news', 'notifications', 'projects', 'roles', 'sales', 'surveys', 'users', 'websiteSettings']));
    const activeCustomers = state.customers.filter((c) => !c.deletedAt);
    const activeEmployees = state.employees.filter((e) => e.isActive);
    const activeSales = state.sales.filter((s) => s.status !== 'DIBATALKAN');
    const finance = computeFinancialSummary(state.financialTransactions, state.sales, state.commissions, state.financeRequests);
    const unpaidCommissions = finance.commissionPayables;
    // Pegawai yang membuka Menu Admin hanya menerima data untuk izin yang diberikan kepadanya.
    const delegated = Boolean(req.session!.delegatedFrom);
    const granted = getEffectivePermissions(state, req.session!.userId, req.session!.delegatedFrom ?? req.session!.role);
    const can = (...keys: string[]) => !delegated || keys.some((key) => granted.includes(key));
    const canPeople = can('manage_users', 'manage_employees', 'manage_customers');
    const canCustomers = can('manage_customers', 'manage_applications', 'manage_sales', 'manage_commissions');
    const canSales = can('manage_sales', 'manage_commissions', 'manage_finance', 'manage_customers');
    const canCommissions = can('manage_commissions', 'manage_finance');
    const canFinance = can('manage_finance');
    const canCms = can('manage_cms');

    res.json({
      permissions: granted,
      delegated,
      metrics: {
        totalCustomers: canCustomers ? activeCustomers.length : 0,
        totalEmployees: activeEmployees.length,
        totalLeads: canCustomers ? state.leads.length : 0,
        totalSales: canSales ? activeSales.length : 0,
        actualIncome: canFinance ? finance.actualIncome : 0,
        actualExpense: canFinance ? finance.actualExpense : 0,
        netCashFlow: canFinance ? finance.netCashFlow : 0,
        totalReceivables: canFinance ? finance.totalReceivables : 0,
        totalPayables: canFinance ? finance.totalPayables : 0,
        commissionPayables: canFinance ? finance.commissionPayables : 0,
        requestPayables: canFinance ? finance.requestPayables : 0,
        pendingFinanceRequests: canFinance ? state.financeRequests.filter((request) => request.status === 'MENUNGGU').length : 0,
        financeRequestsAwaitingPayment: canFinance ? state.financeRequests.filter((request) => request.status === 'DISETUJUI').length : 0,
        pendingTransactionsCount: canFinance ? finance.pendingTransactionsCount : 0,
        unpaidCommissions: canCommissions ? unpaidCommissions : 0,
      },
      employees: delegated && !canPeople && !canCustomers && !canSales && !canCommissions
        ? []
        : delegated ? state.employees.map(({ permissions: _permissions, ...employee }) => employee) : state.employees,
      users: canPeople ? state.users.map(toSafeUser) : [],
      customers: canCustomers ? activeCustomers : [],
      projects: state.projects,
      houseTypes: state.houseTypes,
      houseUnits: state.houseUnits,
      leads: canCustomers ? state.leads : [],
      applications: canCustomers || canSales ? await runSqlRead((db) => withDownPaymentStatus(db, state.applications)) : [],
      applicationHistories: canCustomers ? state.applicationStatusHistories : [],
      documents: canCustomers ? state.documents : [],
      surveys: canCustomers ? state.surveys : [],
      notifications: state.notifications.filter((notification) => notification.userId === req.session!.userId),
      sales: canSales ? state.sales : [],
      commissions: canCommissions ? state.commissions : [],
      commissionPayments: canCommissions ? state.commissionPayments : [],
      financialCategories: canFinance ? state.financialCategories : [],
      financialTransactions: canFinance ? state.financialTransactions : [],
      news: state.news,
      faqs: state.faqs,
      jobVacancies: state.jobVacancies,
      jobApplications: canCms ? state.jobApplications : [],
      websiteSettings: state.websiteSettings,
      roles: delegated ? [] : state.roles,
      auditLogs: can('view_audit_log') ? state.auditLogs.slice(0, 120) : [],
    });
  }));

  // Data & hak akses khusus pegawai dipindahkan ke server/routes/staff.ts (SQL, Tahap 5a).

  // Proyek, tipe rumah & unit dipindahkan ke server/routes/catalog.ts (SQL, Tahap 5a).

  // Applications, Surveys & Documents Verification
  // Pembatalan, ubah tahap, dan hapus dokumen dipindahkan ke server/routes/workflow.ts (SQL).

  // Penjualan, komisi & keuangan (tulis) dipindahkan ke server/routes/finance.ts (SQL, Tahap 4).
  router.get('/commission-payments/:id/proof', requireAuth, elevateFor('manage_commissions', 'manage_finance'), handle(async (req, res) => {
    const { payment, employee } = await runSqlRead(async (db) => {
      const [found] = await selectRows(db, 'hck_commission_payments', { where: 'id = $1', params: [req.params.id] });
      return { payment: found, employee: found ? await findEmployeeById(db, found.employeeId) : null };
    });
    if (!payment?.proofStorageKey) return res.status(404).json({ error: 'Bukti pembayaran tidak ditemukan.' });
    const allowed = req.session!.role === 'ADMIN' || employee?.userId === req.session!.userId;
    if (!allowed) return res.status(403).json({ error: 'Akses bukti pembayaran ditolak.' });
    try {
      const file = await storageAdapter.readPrivateFile(payment.proofStorageKey);
      if (!file) return res.status(404).json({ error: 'Berkas bukti pembayaran tidak tersedia.' });
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
      res.type(file.mimeType).send(file.buffer);
    } catch (error) {
      console.error('[CommissionProofReadError]', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'Gagal memuat bukti pembayaran.' });
    }
  }));

  // Berita, FAQ, lowongan, gambar, pengaturan website & hak akses role dipindahkan ke server/routes/cms.ts (SQL, Tahap 5a).

  // Backup & Export Reports (Excel-compatible CSV)
  router.get('/admin/backup', requireAuth, requireRole(['ADMIN']), handle(async (req, res) => {
    await recordAuditSql(req, {
      action: 'DOWNLOAD_REDACTED_BACKUP',
      entity: 'Backup',
      entityId: 'redacted',
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="backup-hck-aman-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(buildRedactedBackup(await runSqlRead((db) => readState(db, ALL_STATE_KEYS, { fullAuditLog: true }))));
  }));

  // Backup lengkap (termasuk hash password, diperlukan untuk restore penuh) wajib konfirmasi ulang password Admin.
  router.post('/admin/backup/full', requireAuth, requireRole(['ADMIN']), handle(async (req, res) => {
    if (req.session!.delegatedFrom) {
      return res.status(403).json({ error: 'Backup lengkap hanya dapat diunduh akun Admin.' });
    }
    const rate = await consumePublicRateLimit(`full-backup:${req.session!.userId}`, 5, 15 * 60_000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec || 900));
      return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi nanti.' });
    }
    const password = (req.body || {}).password;
    const state = await runSqlRead((db) => readState(db, ALL_STATE_KEYS, { fullAuditLog: true }));
    const admin = state.users.find((user) => user.id === req.session!.userId);
    if (!admin?.passwordHash) {
      return res.status(403).json({ error: 'Akun ini belum memiliki password. Atur password di Profil Saya terlebih dahulu.' });
    }
    if (typeof password !== 'string' || password.length > 128 || !verifyPassword(password, admin.passwordHash)) {
      return res.status(401).json({ error: 'Password konfirmasi salah.' });
    }
    await recordAuditSql(req, {
      action: 'DOWNLOAD_FULL_BACKUP',
      entity: 'Backup',
      entityId: 'full',
    });
    raiseSecurityAlert({
      kind: 'FULL_BACKUP_DOWNLOADED',
      title: 'Backup lengkap diunduh',
      message: `${admin.name} (${admin.email}) mengunduh backup LENGKAP yang memuat hash password seluruh akun.`,
      details: [`IP: ${getClientIp(req)}`, `Waktu: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`, 'Pastikan file backup disimpan terenkripsi.'],
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="backup-hck-lengkap-${new Date().toISOString().slice(0, 10)}.json"`);
    return res.json(state);
  }));

  // Riwayat audit lengkap (arsip tidak terbatas 1000 entri), paginasi berbasis waktu.
  router.get('/admin/audit-logs', requireAuth, ...requireAdminPermission('view_audit_log'), async (req: AuthedRequest, res) => {
    const before = typeof req.query.before === 'string' ? req.query.before : undefined;
    if (before && !Number.isFinite(Date.parse(before))) {
      return res.status(400).json({ error: 'Parameter waktu tidak valid.' });
    }
    const limit = Number.parseInt(String(req.query.limit || '100'), 10);
    if (!Number.isFinite(limit) || limit < 1 || limit > 500) {
      return res.status(400).json({ error: 'Jumlah data per halaman harus 1–500.' });
    }
    try {
      const logs = await dbStore.queryAuditLogs({ before, limit });
      return res.json({ logs, hasMore: logs.length === limit });
    } catch (error) {
      console.error('[AuditQueryError]', error instanceof Error ? error.message : error);
      return res.status(503).json({ error: 'Riwayat audit sedang tidak dapat dimuat.' });
    }
  });

  // Audit SEC-011: pegawai (bukan delegasi keuangan) wajib punya izin melihat penjualan sendiri.
  router.get('/reports/export', requireAuth, elevateFor('manage_finance'), requirePegawaiPermission('view_own_sales'), requireRole(['ADMIN', 'PEGAWAI']), handle(async (req, res) => {
    // Audit navigasi F-7: jenis laporan yang tidak dikenal ditolak (dulu diam-diam dianggap "sales").
    const requestedType = req.query.type ?? 'sales';
    if (requestedType !== 'sales' && requestedType !== 'finance') {
      return res.status(400).json({ error: 'Jenis laporan tidak dikenal. Gunakan type=sales atau type=finance.' });
    }
    const type = requestedType;
    const state = await runSqlRead((db) => readState(db, ['customers', 'employees', 'financialTransactions', 'sales']));
    const emp = state.employees.find((e) => e.userId === req.session!.userId);
    let rows: string[][] = [];

    if (type === 'finance') {
      if (req.session!.role !== 'ADMIN') return res.status(403).json({ error: 'Hanya Admin.' });
      rows = [
        ['Tanggal', 'Tipe', 'Kategori', 'Nominal (IDR)', 'Status', 'Keterangan'],
        ...state.financialTransactions.map((t) => [
          t.transactionDate,
          t.type,
          t.categoryName,
          String(t.amount),
          t.verificationStatus,
          t.description,
        ]),
      ];
    } else {
      const salesList =
        req.session!.role === 'ADMIN'
          ? state.sales
          : state.sales.filter((s) => s.employeeId === emp?.id);
      rows = [
        ['No Penjualan', 'Tanggal', 'Konsumen', 'Marketing', 'Harga Deal (IDR)', 'Booking Fee (IDR)', 'Metode', 'Status'],
        ...salesList.map((s) => {
          const cust = state.customers.find((c) => c.id === s.customerId);
          const seller = state.employees.find((e) => e.id === s.employeeId);
          return [
            s.saleNumber,
            s.saleDate,
            cust?.name || s.customerId,
            seller?.name || s.employeeId,
            String(s.dealPrice),
            String(s.bookingFeePaid),
            s.paymentMethod,
            s.status,
          ];
        }),
      ];
    }

    const csv =
      '\uFEFF' +
      rows
        .map((r) => r.map((cell) => `"${sanitizeCsvCell(cell).replace(/"/g, '""')}"`).join(','))
        .join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="laporan-${type}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }));

  return router;
}
