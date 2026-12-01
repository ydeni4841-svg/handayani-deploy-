import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Bell,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  HelpCircle,
  Home,
  Landmark,
  LayoutDashboard,
  List,
  Megaphone,
  Plus,
  Search,
  SquarePen,
  Trash2,
  UserPlus,
  Newspaper,
  Settings,
  Shield,
  ShieldAlert,
  UserCog,
  Users,
  User,
  Wallet,
  HandCoins,
  ScanFace,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useGreeting } from '../../lib/useGreeting';
import { AdminSalesTargetsPanel } from './AdminSalesTargetsPanel';
import { useRealtimeRefresh } from '../../lib/realtime';
import { useApp } from '../../context/AppContext';
import { FinanceSummaryCards } from '../../components/shared/FinanceSummaryCards';
import { useNavigate } from 'react-router-dom';
import { DashboardLayout, type SidebarNavItem } from '../../components/layout/DashboardLayout';
import { AccountSettingsPanel } from '../../components/shared/AccountSettingsPanel';
import { AdminEmployeeAttendanceDetail } from '../../components/shared/AdminEmployeeAttendanceDetail';
import { AdminAttendancePanel } from '../../components/shared/AdminAttendancePanel';
import { AdminEmployeeLoginEmail } from '../../components/shared/AdminEmployeeLoginEmail';
import { AdminHouseTypePanel } from './AdminHouseTypePanel';
import { AdminLeadsPanel } from './AdminLeadsPanel';
import { AdminBackupControls } from './AdminBackupControls';
import { ApplicationWorkflowPanel } from '../../components/shared/ApplicationWorkflowPanel';
import { CustomerProfile } from '../../components/shared/CustomerProfile';
import { useDocumentViewer } from '../../components/shared/DocumentViewer';
import { AkadCommissionPanel, buildAkadCommissionRows } from '../../components/shared/AkadCommissionPanel';
import { ProfilePhotoPanel } from '../../components/shared/ProfilePhotoPanel';
import { FinanceRequestPanel, FinanceRequestReview } from '../../components/shared/FinanceRequests';
import {
  ConfirmModal,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  StatusLabel,
  UserAvatar,
} from '../../components/ui/SharedUI';
import { Alert, Badge, Button, Card, Field, Input, Modal, NumberInput, PageHeader, SectionHeader, Select, Textarea, cn, PhoneInput } from '../../components/ui/primitives';
import {
  AdminCareerPanel,
  AdminFaqPanel,
  AdminNewsPanel,
  AdminRolesAndAuditPanel,
} from './AdminCmsAndSettings';
import { AdminSettingsPanel } from './AdminSettingsPanel';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT } from '../../shared/passwordPolicy';
import {
  APPLICATION_STAGE_LABELS,
  APPLICATION_STAGE_ORDER,
  buildWhatsappFallbackUrl,
  DOCUMENT_CATEGORY_LABELS,
  formatCompactRupiah,
  formatRupiah,
  customerHasAkad,
  isAkadLockedStage,
  computeSaleBalances,
  DOWN_PAYMENT_CATEGORY,
  SALE_PAYMENT_STATUS_LABELS,
  type SaleBalanceIssue,
} from '../../shared/domain';
import type {
  Application,
  ApplicationStatusHistory,
  ApplicationStage,
  AuditLog,
  Commission,
  CommissionPayment,
  Customer,
  CustomerEmploymentType,
  CustomerMaritalStatus,
  DocumentRecord,
  Employee,
  FaqItem,
  FinancialCategory,
  FinancialTransaction,
  HouseType,
  HouseUnit,
  JobApplication,
  JobVacancy,
  Lead,
  NewsArticle,
  NotificationItem,
  Project,
  RolePermission,
  Sale,
  Survey,
  UserAccount,
  WebsiteSetting,
} from '../../shared/types';

interface AdminOverviewData {
  metrics: {
    totalCustomers: number;
    totalEmployees: number;
    totalLeads: number;
    totalSales: number;
    actualIncome: number;
    actualExpense: number;
    netCashFlow: number;
    totalReceivables: number;
    totalPayables: number;
    commissionPayables: number;
    requestPayables: number;
    pendingFinanceRequests: number;
    financeRequestsAwaitingPayment: number;
    pendingTransactionsCount: number;
    unpaidCommissions: number;
  };
  employees: Employee[];
  users: Omit<UserAccount, 'passwordHash'>[];
  customers: Customer[];
  projects: Project[];
  houseTypes: HouseType[];
  houseUnits: HouseUnit[];
  leads: Lead[];
  applications: Application[];
  applicationHistories: ApplicationStatusHistory[];
  documents: DocumentRecord[];
  surveys: Survey[];
  notifications: NotificationItem[];
  sales: Sale[];
  commissions: Commission[];
  commissionPayments?: CommissionPayment[];
  financialCategories: FinancialCategory[];
  financialTransactions: FinancialTransaction[];
  news: NewsArticle[];
  faqs: FaqItem[];
  jobVacancies: JobVacancy[];
  jobApplications: JobApplication[];
  websiteSettings: WebsiteSetting;
  roles: RolePermission[];
  auditLogs: AuditLog[];
}

const SIDEBAR_ITEMS: SidebarNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Ringkasan', shortLabel: 'Beranda' },
  { id: 'notifikasi', label: 'Notifikasi', icon: Bell, group: 'Ringkasan' },
  { id: 'konsumen', label: 'Konsumen & Pengajuan', icon: Users, group: 'Penjualan', shortLabel: 'Konsumen' },
  { id: 'prospek', label: 'Penugasan Prospek', icon: Megaphone, group: 'Penjualan', shortLabel: 'Prospek' },
  { id: 'produk', label: 'Produk & Unit', icon: Home, group: 'Penjualan', shortLabel: 'Produk' },
  { id: 'pegawai', label: 'Pegawai', icon: UserCog, group: 'Penjualan' },
  { id: 'absensi', label: 'Absensi & Wajah', icon: ScanFace, group: 'Penjualan', shortLabel: 'Absensi' },
  { id: 'komisi', label: 'Komisi', icon: Award, group: 'Keuangan' },
  { id: 'keuangan', label: 'Keuangan', icon: Wallet, group: 'Keuangan' },
  { id: 'pengajuan-keuangan', label: 'Pengajuan Keuangan', icon: HandCoins, group: 'Keuangan', shortLabel: 'Pengajuan' },
  { id: 'laporan', label: 'Laporan', icon: FileSpreadsheet, group: 'Keuangan' },
  { id: 'berita', label: 'Berita', icon: Newspaper, group: 'Konten website' },
  { id: 'faq', label: 'FAQ', icon: HelpCircle, group: 'Konten website' },
  { id: 'karier', label: 'Karier', icon: Briefcase, group: 'Konten website' },
  { id: 'pengaturan', label: 'Pengaturan Website', icon: Settings, group: 'Konten website', shortLabel: 'Pengaturan' },
  { id: 'hak-akses', label: 'Hak Akses', icon: Shield, group: 'Sistem' },
  { id: 'audit-log', label: 'Audit Log', icon: ShieldAlert, group: 'Sistem' },
  { id: 'profil-akun', label: 'Profil Saya', icon: User, group: 'Sistem', shortLabel: 'Profil' },
];

/** Label aktivitas audit yang mudah dibaca (kode tetap tersimpan apa adanya di Audit Log). */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  LOGIN: 'masuk ke sistem',
  LOGOUT: 'keluar dari sistem',
  CREATE_APPLICATION: 'membuat pengajuan',
  APPROVE_APPLICATION: 'menyetujui pengajuan',
  REJECT_APPLICATION: 'menolak pengajuan',
  SLIK_PASSED: 'mencatat SLIK lolos',
  SLIK_FAILED: 'mencatat SLIK tidak lolos',
  UPDATE_APPLICATION_STAGE: 'memperbarui tahap pengajuan',
  CANCEL_HOUSE_APPLICATION: 'membatalkan pengajuan',
  UPLOAD_VERIFIED_APPLICATION_DOCUMENT: 'mengunggah dokumen pengajuan',
  SUBMIT_COMPLETE_APPLICATION_DOCUMENTS: 'mengajukan dokumen ke bank',
  VERIFY_DOCUMENT_APPROVED: 'menerima dokumen',
  VERIFY_DOCUMENT_REJECTED: 'meminta revisi dokumen',
  DELETE_DOCUMENT: 'menghapus dokumen',
  CREATE_CUSTOMER: 'menambah konsumen',
  UPDATE_CUSTOMER: 'memperbarui data konsumen',
  DELETE_CUSTOMER: 'mengarsipkan konsumen',
  CREATE_USER_ACCOUNT: 'membuat akun pengguna',
  UPDATE_USER_ACCOUNT: 'memperbarui akun pengguna',
};
const auditActionLabel = (action: string) => AUDIT_ACTION_LABELS[action] ?? action.toLowerCase().replace(/_/g, ' ');

// Izin Admin yang dibutuhkan setiap menu. Kosong = hanya akun Admin. Notifikasi selalu tersedia.
const SECTION_PERMISSIONS: Record<string, string[]> = {
  dashboard: [],
  pegawai: ['manage_employees', 'manage_users'],
  absensi: ['manage_employees'],
  konsumen: ['manage_customers', 'manage_applications', 'manage_sales'],
  prospek: ['manage_customers'],
  produk: ['manage_products'],
  komisi: ['manage_commissions'],
  keuangan: ['manage_finance'],
  'pengajuan-keuangan': ['submit_finance_request'],
  laporan: ['manage_finance'],
  berita: ['manage_cms'],
  faq: ['manage_cms'],
  karier: ['manage_cms'],
  pengaturan: ['manage_cms'],
  'profil-akun': [],
  'hak-akses': [],
  'audit-log': ['view_audit_log'],
};
const BACK_TO_PEGAWAI = 'portal-pegawai';

function saleIssueText(issues: SaleBalanceIssue[], bookingExceedsDeal: boolean): string {
  if (bookingExceedsDeal || issues.includes('BOOKING_FEE_EXCEEDS_DEAL')) return 'Periksa: booking fee > harga deal';
  if (issues.includes('OVERPAID')) return 'Periksa: pembayaran > harga deal';
  return '';
}


export function AdminPortal() {
  const greeting = useGreeting();
  const { addToast, refreshPublicData, authUser, authPermissions } = useApp();
  const navigate = useNavigate();
  // Pegawai yang diberi izin Admin membuka portal ini dalam mode terbatas.
  const isDelegated = authUser?.role === 'PEGAWAI';
  const can = (...permissions: string[]) => !isDelegated || permissions.some((permission) => authPermissions.includes(permission));
  const canSection = (id: string) => {
    if (!isDelegated || id === 'notifikasi') return true;
    const needed = SECTION_PERMISSIONS[id];
    return Boolean(needed && needed.length > 0 && can(...needed));
  };
  const sidebarItems: SidebarNavItem[] = isDelegated
    ? [{ id: BACK_TO_PEGAWAI, label: 'Kembali ke Portal Pegawai', icon: ArrowLeft }, ...SIDEBAR_ITEMS.filter((item) => canSection(item.id))]
    : SIDEBAR_ITEMS;
  const firstSection = sidebarItems.find((item) => item.id !== BACK_TO_PEGAWAI && item.id !== 'notifikasi')?.id || 'notifikasi';
  const [rawSection, setSection] = useState(isDelegated ? firstSection : 'dashboard');
  const section = canSection(rawSection) ? rawSection : firstSection;
  const [customerManagerTab] = useState('customers');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [usernameAvailability, setUsernameAvailability] = useState<{
    status: 'idle' | 'checking' | 'available' | 'taken' | 'error';
    message: string;
  }>({ status: 'idle', message: '' });
  const [selectedEmployeeUserId, setSelectedEmployeeUserId] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerMarketingFilter, setCustomerMarketingFilter] = useState('SEMUA');
  const [customerProgressFilter, setCustomerProgressFilter] = useState('SEMUA');
  const [customerStartDate, setCustomerStartDate] = useState('');
  const [customerEndDate, setCustomerEndDate] = useState('');
  const [customerSort, setCustomerSort] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [customerPage, setCustomerPage] = useState(1);
  // 'list' = Daftar Konsumen, 'create' = halaman Input Konsumen & Akun Login.
  const [customerView, setCustomerView] = useState<'list' | 'create'>('list');
  const [customerEditing, setCustomerEditing] = useState(false);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [akadShowAll, setAkadShowAll] = useState(false);
  const [documentReviewNotes, setDocumentReviewNotes] = useState<Record<string, string>>({});
  const { openDocument, viewer: documentViewer } = useDocumentViewer();

  // Confirm delete customer modal
  const [deleteCustTarget, setDeleteCustTarget] = useState<Customer | null>(null);

  // Create Account form
  const [acctForm, setAcctForm] = useState({
    username: '',
    email: '',
    name: '',
    password: '',
    phone: '',
    position: 'Marketing Executive',
    employeeId: '',
    employmentType: 'KARYAWAN_PNS' as CustomerEmploymentType,
    maritalStatus: 'BELUM_MENIKAH_CERAI' as CustomerMaritalStatus,
    leadSource: 'WEBSITE',
    customerNotes: '',
  });

  // Update house type price
  const [newUnitForm, setNewUnitForm] = useState({ blockCode: '', houseTypeId: '', landArea: 72, buildingArea: 45, price: 0 });

  // Sale form
  const [saleForm, setSaleForm] = useState({
    customerId: '',
    employeeId: '',
    houseUnitId: '',
    dealPrice: 0,
    bookingFeePaid: 0,
    paymentMethod: 'KPR' as 'KPR' | 'CASH_KERAS' | 'CASH_BERTAHAP',
    saleDate: new Date().toISOString().slice(0, 10),
    commissionRuleValue: 2,
  });

  // Koreksi nominal penjualan (salah input)
  const [saleCorrection, setSaleCorrection] = useState<{ sale: Sale; dealPrice: string; bookingFeePaid: string; reason: string } | null>(null);
  const [verifyingTxId, setVerifyingTxId] = useState<string | null>(null);
  const [dpReject, setDpReject] = useState<{ transaction: FinancialTransaction; reason: string; error: string } | null>(null);
  const [saleCorrectionError, setSaleCorrectionError] = useState('');
  const [savingSaleCorrection, setSavingSaleCorrection] = useState(false);

  // Finance tx form
  const [txForm, setTxForm] = useState({
    categoryId: 'fcat-in-1',
    type: 'PEMASUKAN' as 'PEMASUKAN' | 'PENGELUARAN',
    amount: 0,
    transactionDate: new Date().toISOString().slice(0, 10),
    description: '',
    /** Pemasukan yang terhubung ke penjualan mengurangi piutang penjualan tersebut. */
    saleId: '',
  });

  /**
   * background = muat ulang real-time atau setelah aksi: tanpa skeleton (panel & formulir yang terbuka
   * tidak di-unmount), dan bila gagal data lama tetap tampil.
   */
  const fetchOverview = useCallback(async (background: boolean) => {
    if (!background) {
      setLoading(true);
      setError('');
    }
    try {
      const resp = await fetch('/api/admin/overview', { credentials: 'include' });
      const json = await resp.json();
      if (!resp.ok) {
        if (!background) setError(json.error || 'Gagal memuat data Admin.');
        return;
      }
      setData(json);
      setError('');
    } catch {
      if (!background) setError('Gagal terhubung ke server.');
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  const loadData = useCallback(() => fetchOverview(false), [fetchOverview]);

  // Real-time: berkas, pengajuan, keuangan, prospek, dan notifikasi dari pihak lain tampil tanpa refresh.
  useRealtimeRefresh(() => fetchOverview(true));

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (section !== 'konsumen' || customerView !== 'create') return;

    const username = acctForm.username.trim();
    if (!username) {
      setUsernameAvailability({ status: 'idle', message: '' });
      return;
    }
    if (username.length < 3 || username.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      setUsernameAvailability({
        status: 'error',
        message: 'Username minimal 3 karakter; gunakan huruf, angka, titik, garis bawah, atau strip.',
      });
      return;
    }

    const controller = new AbortController();
    setUsernameAvailability({ status: 'checking', message: '' });
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/admin/customers/accounts/check-username', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({ username }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Gagal memeriksa username.');
        setUsernameAvailability(result.available
          ? { status: 'available', message: 'Username tersedia.' }
          : { status: 'taken', message: 'Username sudah digunakan. Silakan pilih username lain.' });
      } catch (checkError) {
        if (controller.signal.aborted) return;
        setUsernameAvailability({
          status: 'error',
          message: checkError instanceof Error ? checkError.message : 'Gagal memeriksa username.',
        });
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [acctForm.username, customerView, section]);

  const resetAcctForm = () => setAcctForm({
    username: '',
    email: '',
    name: '',
    password: '',
    phone: '',
    position: 'Marketing Executive',
    employeeId: '',
    employmentType: 'KARYAWAN_PNS',
    maritalStatus: 'BELUM_MENIKAH_CERAI',
    leadSource: 'WEBSITE',
    customerNotes: '',
  });

  const openCustomerCreate = () => {
    resetAcctForm();
    setUsernameAvailability({ status: 'idle', message: '' });
    setSelectedCustomerId(null);
    setCustomerView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeCustomerCreate = () => {
    resetAcctForm();
    setUsernameAvailability({ status: 'idle', message: '' });
    setCustomerView('list');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCreateUser = async (e: React.FormEvent, role: 'PEGAWAI' | 'KONSUMEN') => {
    e.preventDefault();
    if (role === 'KONSUMEN' && usernameAvailability.status !== 'available') {
      addToast('error', usernameAvailability.message || 'Pastikan username tersedia terlebih dahulu.');
      return;
    }
    if (role === 'KONSUMEN') {
      if (creatingCustomer) return;
      setCreatingCustomer(true);
    }
    try {
      const resp = await fetch(role === 'PEGAWAI' ? '/api/admin/users' : '/api/admin/customers/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...acctForm, role }),
      });
      const json = await resp.json();
      if (resp.ok) {
        addToast('success', `Akun ${json.user.name} (${json.user.role}) berhasil dibuat.`);
        resetAcctForm();
        if (role === 'KONSUMEN') {
          // Akun terbuat → kembali otomatis ke Daftar Konsumen dengan data terbaru.
          setUsernameAvailability({ status: 'idle', message: '' });
          setCustomerSearch('');
          setCustomerMarketingFilter('SEMUA');
          setCustomerProgressFilter('SEMUA');
          setCustomerStartDate('');
          setCustomerEndDate('');
          setCustomerSort('newest');
          setCustomerPage(1);
          setCustomerView('list');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        await loadData();
      } else {
        addToast('error', json.error || 'Gagal membuat akun.');
      }
    } catch {
      addToast('error', 'Gagal terhubung ke server.');
    } finally {
      if (role === 'KONSUMEN') setCreatingCustomer(false);
    }
  };

  const handleToggleUser = async (id: string) => {
    const resp = await fetch(`/api/admin/users/${id}/toggle-active`, { method: 'PUT', credentials: 'include' });
    const json = await resp.json();
    if (resp.ok) {
      addToast('info', `Status akun diperbarui.`);
      await loadData();
    } else {
      addToast('error', json.error || 'Gagal mengubah status akun.');
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteCustTarget) return;
    const resp = await fetch(`/api/admin/customers/${deleteCustTarget.id}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (resp.ok) {
      addToast('info', `Konsumen ${deleteCustTarget.name} diarsipkan (soft delete).`);
      setDeleteCustTarget(null);
      await loadData();
    }
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.projects[0]) return;
    const htId = newUnitForm.houseTypeId || data.houseTypes[0]?.id;
    const houseType = data.houseTypes.find((entry) => entry.id === htId);
    const resp = await fetch('/api/admin/house-units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        ...newUnitForm,
        // Unit mewarisi proyek dan luas dari tipe rumahnya.
        projectId: houseType?.projectId || data.projects[0].id,
        houseTypeId: htId,
        landArea: houseType?.landArea ?? newUnitForm.landArea,
        buildingArea: houseType?.buildingArea ?? newUnitForm.buildingArea,
      }),
    });
    if (resp.ok) {
      addToast('success', 'Unit baru ditambahkan.');
      setNewUnitForm({ blockCode: '', houseTypeId: '', landArea: 72, buildingArea: 45, price: 0 });
      await Promise.all([loadData(), refreshPublicData()]);
    }
  };

  const handleUpdateStage = async (appId: string, stage: ApplicationStage, bankApprovalStatus: Application['bankApprovalStatus'], note: string) => {
    const resp = await fetch(`/api/admin/applications/${appId}/stage`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ stage, bankApprovalStatus, note }),
    });
    const json = await resp.json();
    if (resp.ok) {
      addToast('success', `Tahap pengajuan diperbarui ke ${APPLICATION_STAGE_LABELS[stage]}.`);
      await loadData();
    } else {
      addToast('error', json.error || 'Gagal memperbarui tahap.');
    }
  };

  const requestStageUpdate = (
    application: Application,
    stage: ApplicationStage,
    bankApprovalStatus: Application['bankApprovalStatus']
  ) => {
    if (stage === 'DIBATALKAN' && !window.confirm(`Batalkan pengajuan ${application.applicationNumber}? Tindakan ini akan dicatat.`)) {
      void loadData();
      return;
    }
    const note = window.prompt('Masukkan alasan pembaruan status (minimal 5 karakter):')?.trim() || '';
    if (note.length < 5) {
      addToast('error', 'Alasan pembaruan status wajib diisi minimal 5 karakter.');
      void loadData();
      return;
    }
    void handleUpdateStage(application.id, stage, bankApprovalStatus, note);
  };

  const handleVerifyDoc = async (docId: string, status: 'TERVERIFIKASI' | 'PERLU_REVISI') => {
    const reviewNote = documentReviewNotes[docId]?.trim() || '';
    if (status === 'PERLU_REVISI' && reviewNote.length < 5) {
      addToast('error', 'Keterangan penolakan dokumen minimal 5 karakter.');
      return;
    }
    const resp = await fetch(`/api/admin/documents/${docId}/verify`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ status, reviewNote }),
    });
    const result = await resp.json();
    if (resp.ok) {
      addToast('success', `Dokumen ditandai ${status.replace(/_/g, ' ')}.`);
      await loadData();
    } else {
      addToast('error', result.error || 'Gagal memverifikasi dokumen.');
    }
  };

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.projects[0]) return;
    const unit = data.houseUnits.find((u) => u.id === saleForm.houseUnitId);
    const resp = await fetch('/api/admin/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        ...saleForm,
        projectId: data.projects[0].id,
        houseTypeId: unit?.houseTypeId || data.houseTypes[0]?.id,
        commissionRuleType: 'PERSENTASE',
      }),
    });
    const json = await resp.json();
    if (resp.ok) {
      addToast('success', `Penjualan ${json.sale.saleNumber} dicatat. Komisi menunggu verifikasi.`);
      await Promise.all([loadData(), refreshPublicData()]);
    } else {
      addToast('error', json.error || 'Gagal mencatat penjualan.');
    }
  };

  const handleCreateTx = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await fetch('/api/admin/finance/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(txForm),
    });
    const json = await resp.json();
    if (resp.ok) {
      addToast('success', 'Transaksi keuangan tercatat.');
      setTxForm({ ...txForm, amount: 0, description: '', saleId: '' });
      await loadData();
    } else {
      addToast('error', json.error || 'Gagal menyimpan transaksi.');
    }
  };

  /** Verifikasi / tolak pemasukan yang menunggu (mis. DP yang diinput Marketing). */
  const handleVerifyTransaction = async (transaction: FinancialTransaction, status: 'TERVERIFIKASI' | 'DITOLAK', note = ''): Promise<boolean> => {
    if (verifyingTxId) return false;
    setVerifyingTxId(transaction.id);
    try {
      const resp = await fetch(`/api/admin/finance/transactions/${encodeURIComponent(transaction.id)}/verification`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status, note }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        addToast('error', json.error || 'Gagal memverifikasi transaksi.');
        return false;
      }
      addToast('success', status === 'TERVERIFIKASI' ? `DP ${formatRupiah(transaction.amount)} diverifikasi; piutang diperbarui.` : 'DP ditolak dan tidak dihitung sebagai pemasukan.');
      await loadData();
      return true;
    } catch {
      addToast('error', 'Gangguan koneksi ke server. Coba lagi.');
      return false;
    } finally {
      setVerifyingTxId(null);
    }
  };

  const openTransactionProof = (transaction: FinancialTransaction) => openDocument({
    url: `/api/admin/finance/transactions/${transaction.id}/proof`,
    fileName: transaction.proofOriginalName || 'bukti-dp',
    mimeType: transaction.proofMimeType,
    title: `Bukti DP · ${transaction.description}`,
  });

  const handleSaveSaleCorrection = async () => {
    if (!saleCorrection || savingSaleCorrection) return;
    const dealPrice = Number(saleCorrection.dealPrice);
    const bookingFeePaid = Number(saleCorrection.bookingFeePaid);
    // Validasi cepat di browser; server tetap sumber kebenaran.
    if (!Number.isFinite(dealPrice) || dealPrice <= 0) return setSaleCorrectionError('Harga deal harus lebih dari 0.');
    if (!Number.isFinite(bookingFeePaid) || bookingFeePaid < 0) return setSaleCorrectionError('Booking fee tidak boleh negatif.');
    if (bookingFeePaid > dealPrice) return setSaleCorrectionError('Booking fee tidak boleh melebihi harga deal.');
    if (saleCorrection.reason.trim().length < 10) return setSaleCorrectionError('Alasan koreksi minimal 10 karakter.');
    setSavingSaleCorrection(true);
    setSaleCorrectionError('');
    try {
      const resp = await fetch(`/api/admin/sales/${encodeURIComponent(saleCorrection.sale.id)}/correction`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dealPrice, bookingFeePaid, reason: saleCorrection.reason.trim() }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setSaleCorrectionError(json.error || 'Gagal menyimpan koreksi penjualan.');
        return;
      }
      addToast('success', `Penjualan ${saleCorrection.sale.saleNumber} dikoreksi${json.recalculatedCommissions ? `; ${json.recalculatedCommissions} komisi dihitung ulang` : ''}.`);
      if (json.lockedCommissions) {
        addToast('info', 'Komisi penjualan ini sudah dibayarkan sehingga tidak diubah. Periksa selisihnya secara manual.');
      }
      setSaleCorrection(null);
      await loadData();
    } catch {
      setSaleCorrectionError('Gangguan koneksi ke server. Coba lagi.');
    } finally {
      setSavingSaleCorrection(false);
    }
  };

  // Saldo per penjualan (terbayar & sisa piutang) — butuh data transaksi, jadi hanya untuk yang berizin keuangan.
  const canSeeBalances = can('manage_finance');
  const balanceBySale = new Map(
    (data && canSeeBalances ? computeSaleBalances(data.financialTransactions, data.sales) : []).map((b) => [b.saleId, b])
  );
  const payableSales = (data?.sales || []).filter(
    (s) => s.status !== 'DIBATALKAN' && (balanceBySale.get(s.id)?.receivable ?? 0) > 0
  );
  /** Penjualan batal yang punya DP (terverifikasi / menunggu): tetap tampil di tabel piutang dengan piutang Rp 0. */
  const cancelledWithDp = new Set(
    (data?.financialTransactions || [])
      .filter((t) => t.saleId && t.categoryId === DOWN_PAYMENT_CATEGORY.id && t.verificationStatus !== 'DITOLAK')
      .map((t) => t.saleId!)
      .filter((saleId) => data?.sales.some((s) => s.id === saleId && s.status === 'DIBATALKAN'))
  );
  const flaggedSales = (data?.sales || []).filter(
    (s) => s.status !== 'DIBATALKAN' && (s.bookingFeePaid > s.dealPrice || (balanceBySale.get(s.id)?.issues.length ?? 0) > 0)
  );

  const financeChart = data
    ? [
        { name: 'Pemasukan Aktual', nominal: data.metrics.actualIncome },
        { name: 'Pengeluaran Aktual', nominal: data.metrics.actualExpense },
        { name: 'Hutang Komisi', nominal: data.metrics.totalPayables },
        { name: 'Piutang Penjualan', nominal: data.metrics.totalReceivables },
      ]
    : [];
  const selectedEmployeeUser = data?.users.find(
    (user) => user.id === selectedEmployeeUserId && user.role === 'PEGAWAI'
  ) || null;
  const selectedEmployeeRecord = data?.employees.find(
    (employee) => employee.userId === selectedEmployeeUserId
  ) || null;
  const selectedCustomer = data?.customers.find((customer) => customer.id === selectedCustomerId) || null;
  const selectedCustomerUser = selectedCustomer?.userId
    ? data?.users.find((user) => user.id === selectedCustomer.userId) || null
    : null;
  const customerProgress = (customer: Customer) => {
    const applicationList = data?.applications
      .filter((application) => application.customerId === customer.id)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)) || [];
    const activeApplication = applicationList.find((application) =>
      !['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'].includes(application.stage)
    );
    if (activeApplication) return { value: activeApplication.stage, label: APPLICATION_STAGE_LABELS[activeApplication.stage] };
    const latestApplication = applicationList[0];
    if (latestApplication) return { value: latestApplication.stage, label: APPLICATION_STAGE_LABELS[latestApplication.stage] };
    const hasSurvey = data?.surveys.some((survey) => survey.customerId === customer.id && survey.status !== 'DIBATALKAN');
    return hasSurvey ? { value: 'SURVEI', label: 'Survei' } : { value: 'BELUM_ADA', label: 'Belum Ada Pengajuan' };
  };
  // Konsumen yang sudah Akad / Serah Terima tidak tampil di Daftar Konsumen;
  // mereka otomatis pindah ke "Daftar Konsumen Sudah Akad".
  const filteredCustomers = (data?.customers || [])
    .filter((customer) => !customerHasAkad(data?.applications || [], customer.id))
    .filter((customer) => {
      const username = data?.users.find((user) => user.id === customer.userId)?.username || '';
      const query = customerSearch.trim().toLowerCase();
      const progress = customerProgress(customer).value;
      return (
        (!query || [customer.name, customer.phone, customer.email, username].some((value) => value.toLowerCase().includes(query)))
        && (customerMarketingFilter === 'SEMUA' || customer.employeeId === customerMarketingFilter)
        && (customerProgressFilter === 'SEMUA' || progress === customerProgressFilter)
        && (!customerStartDate || customer.createdAt.slice(0, 10) >= customerStartDate)
        && (!customerEndDate || customer.createdAt.slice(0, 10) <= customerEndDate)
      );
    })
    .sort((left, right) => customerSort === 'name'
      ? left.name.localeCompare(right.name, 'id')
      : customerSort === 'oldest'
        ? left.createdAt.localeCompare(right.createdAt)
        : right.createdAt.localeCompare(left.createdAt));
  const customerPageSize = 10;
  const customerPageCount = Math.max(1, Math.ceil(filteredCustomers.length / customerPageSize));
  const pagedCustomers = filteredCustomers.slice((customerPage - 1) * customerPageSize, customerPage * customerPageSize);
  const selectedCustomerApplications = data?.applications
    .filter((application) => application.customerId === selectedCustomer?.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt)) || [];
  const selectedCustomerActiveApplication = selectedCustomerApplications.find((application) =>
    !['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'].includes(application.stage)
  );

  return (
    <DashboardLayout
      portalTitle={isDelegated ? 'Menu Admin (Akses Pegawai)' : 'Administrator Perusahaan'}
      items={sidebarItems}
      activeSection={section}
      onSelectSection={(next) => {
        if (next === BACK_TO_PEGAWAI) {
          navigate('/pegawai');
          return;
        }
        if (next === 'konsumen') {
          setCustomerView('list');
          setCustomerEditing(false);
          setSelectedCustomerId(null);
        }
        setSection(next);
      }}
      notifications={data?.notifications || []}
      onReloadNotifications={loadData}
      notificationSection="notifikasi"
      mobilePrimaryIds={['dashboard', 'konsumen', 'prospek', 'keuangan'].filter((id) => canSection(id))}
    >
      {documentViewer}
      <ConfirmModal
        open={Boolean(deleteCustTarget)}
        title="Arsipkan Data Konsumen?"
        message={`Data konsumen "${deleteCustTarget?.name}" akan diarsipkan (soft delete) dan dicatat ke dalam Audit Log.`}
        confirmLabel="Arsipkan"
        danger
        onConfirm={handleConfirmDeleteCustomer}
        onCancel={() => setDeleteCustTarget(null)}
      />

      {loading && <LoadingSkeleton rows={6} />}
      {!loading && error && <ErrorBanner message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <>
          {section === 'notifikasi' && (
            <div className="space-y-6">
              <PageHeader title="Notifikasi" description={`${data.notifications.filter((item) => !item.isRead).length} belum dibaca`} />
              {data.notifications.length === 0 ? (
                <EmptyState icon={Bell} title="Belum ada notifikasi" description="Pembaruan pengajuan, dokumen, dan aktivitas pegawai akan tampil di sini." />
              ) : (
                <Card padded={false}>
                  <ul className="divide-y divide-line">
                    {data.notifications.map((notification) => (
                      <li key={notification.id} className={cn('flex gap-3 px-5 py-4', !notification.isRead && 'bg-brand-soft/40')}>
                        <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', notification.isRead ? 'bg-line-strong' : 'bg-brand')} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-ink">{notification.title}</p>
                            <span className="text-xs tabular-nums text-ink-muted">{new Date(notification.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                          </div>
                          <p className="mt-0.5 text-sm text-ink-soft">{notification.message}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
          {section === 'dashboard' && (() => {
            const customerName = (id: string) => data.customers.find((entry) => entry.id === id)?.name || 'Konsumen';
            const BANK_STAGE_ACTIONS: Partial<Record<ApplicationStage, string>> = {
              PENGAJUAN_KE_BANK: 'Mulai analisis bank',
              ANALISIS_BANK: 'Lanjut ke menunggu persetujuan',
              MENUNGGU_PERSETUJUAN: 'Catat keputusan bank',
              SP3K: 'Jadwalkan akad',
              AKAD: 'Catat serah terima',
            };
            const openCustomerDetail = (customerId: string) => {
              setCustomerView('list');
              setCustomerEditing(false);
              setSelectedCustomerId(customerId);
              setSection('konsumen');
              window.scrollTo({ top: 0 });
            };
            const queue: Array<{ key: string; icon: React.ComponentType<{ className?: string }>; tone: 'accent' | 'warning' | 'info'; title: string; detail: string; onOpen: () => void }> = [];
            for (const application of data.applications) {
              const action = BANK_STAGE_ACTIONS[application.stage];
              if (action) {
                queue.push({
                  key: `app-${application.id}`, icon: Landmark, tone: application.stage === 'MENUNGGU_PERSETUJUAN' ? 'warning' : 'info',
                  title: action, detail: `${customerName(application.customerId)} · ${application.applicationNumber}${application.bankName ? ` · ${application.bankName}` : ''}`,
                  onOpen: () => openCustomerDetail(application.customerId),
                });
              }
            }
            const unassignedLeads = data.leads.filter((lead) => !lead.employeeId && lead.status !== 'TIDAK_BERHASIL' && lead.status !== 'BERHASIL_CLOSING');
            if (unassignedLeads.length > 0 && canSection('prospek')) {
              queue.push({ key: 'leads', icon: Megaphone, tone: 'accent', title: `Tugaskan ${unassignedLeads.length} prospek baru`, detail: unassignedLeads.slice(0, 3).map((lead) => lead.name).join(', '), onOpen: () => setSection('prospek') });
            }
            const pendingDp = data.financialTransactions.filter((t) => t.verificationStatus === 'MENUNGGU' && t.categoryId === DOWN_PAYMENT_CATEGORY.id);
            if (pendingDp.length > 0 && canSection('keuangan')) {
              queue.push({ key: 'pending-dp', icon: Wallet, tone: 'warning', title: `Verifikasi ${pendingDp.length} DP dari Marketing`, detail: pendingDp.slice(0, 3).map((t) => `${t.description} · ${formatRupiah(t.amount)}`).join(', '), onOpen: () => setSection('keuangan') });
            }
            if (data.metrics.pendingFinanceRequests > 0 && canSection('keuangan')) {
              queue.push({ key: 'finance-requests', icon: HandCoins, tone: 'warning', title: `Putuskan ${data.metrics.pendingFinanceRequests} pengajuan keuangan`, detail: 'Setujui atau tolak di menu Keuangan', onOpen: () => setSection('keuangan') });
            }
            if (data.metrics.financeRequestsAwaitingPayment > 0 && canSection('keuangan')) {
              queue.push({ key: 'finance-requests-pay', icon: Wallet, tone: 'info', title: `${data.metrics.financeRequestsAwaitingPayment} pengajuan menunggu pencairan / pelunasan`, detail: 'Unggah bukti pembayaran di menu Keuangan', onOpen: () => setSection('keuangan') });
            }
            if (data.metrics.unpaidCommissions > 0 && canSection('komisi')) {
              queue.push({ key: 'commissions', icon: Award, tone: 'warning', title: 'Komisi menunggu pembayaran', detail: formatRupiah(data.metrics.unpaidCommissions), onOpen: () => setSection('komisi') });
            }
            const activeApplications = data.applications.filter((application) => !['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'].includes(application.stage)).length;
            const availableUnits = data.houseUnits.filter((unit) => unit.status === 'TERSEDIA').length;
            return (
              <div className="space-y-6">
                <PageHeader
                  title={`${greeting}, ${(authUser?.nickname || authUser?.name || 'Admin').split(' ')[0]}`}
                  description={queue.length > 0 ? `${queue.length} hal menunggu tindakan Anda` : 'Tidak ada pekerjaan yang tertunda'}
                />

                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card lg:grid-cols-4">
                  {[
                    { label: 'Konsumen', value: data.metrics.totalCustomers, hint: `${data.metrics.totalLeads} prospek` },
                    { label: 'Pengajuan aktif', value: activeApplications, hint: `${availableUnits} unit tersedia` },
                    { label: 'Penjualan', value: data.metrics.totalSales, hint: 'Penjualan aktif' },
                    { label: 'Unit tersedia', value: availableUnits, hint: `dari ${data.houseUnits.length} unit` },
                  ].map((metric) => (
                    <div key={metric.label} className="bg-surface px-5 py-4">
                      <p className="text-xs text-ink-muted">{metric.label}</p>
                      <p className="mt-1 truncate font-display text-xl font-bold tabular-nums text-ink">{metric.value}</p>
                      <p className="mt-0.5 truncate text-xs text-ink-muted">{metric.hint}</p>
                    </div>
                  ))}
                </div>

                {can('manage_finance') && (
                  <FinanceSummaryCards
                    metrics={data.metrics}
                    pendingTransactionsCount={data.metrics.pendingTransactionsCount}
                    onOpen={setSection}
                    canOpen={canSection}
                  />
                )}

                <div className="grid gap-6 lg:grid-cols-5">
                  <Card className="lg:col-span-3" padded={false}>
                    <div className="p-5 pb-3 sm:p-6 sm:pb-3">
                      <SectionHeader title="Perlu tindakan" description="Proses bank yang menunggu Admin, prospek tanpa Marketing PJ, dan komisi yang belum dibayar." />
                    </div>
                    {queue.length === 0 ? (
                      <div className="px-6 pb-6">
                        <EmptyState icon={CheckCircle2} title="Semua beres" description="Tidak ada proses yang menunggu tindakan Admin." compact />
                      </div>
                    ) : (
                      <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto border-t border-line">
                        {queue.map((item) => {
                          const Icon = item.icon;
                          return (
                            <li key={item.key}>
                              <button type="button" onClick={item.onOpen} className="group flex w-full items-center gap-4 px-5 py-3.5 text-left transition-colors hover:bg-canvas/70 sm:px-6">
                                <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', item.tone === 'warning' ? 'bg-warning-soft text-warning' : item.tone === 'accent' ? 'bg-accent-soft text-accent-strong' : 'bg-brand-soft text-brand-fg')}>
                                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm font-medium text-ink">{item.title}</span>
                                  <span className="block truncate text-xs text-ink-muted">{item.detail}</span>
                                </span>
                                <ArrowRight className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand-fg" aria-hidden="true" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Card>

                  <Card className="lg:col-span-2">
                    <SectionHeader title="Grafik keuangan" description="Pemasukan, pengeluaran, hutang, dan piutang." />
                    <div className="mt-4 h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={financeChart} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--ink-muted)' }} tickFormatter={(value: string) => value.split(' ')[0]} axisLine={false} tickLine={false} />
                          <YAxis width={64} tick={{ fontSize: 11, fill: 'var(--ink-muted)' }} tickFormatter={(v) => formatCompactRupiah(Number(v))} axisLine={false} tickLine={false} />
                          <Tooltip
                            cursor={{ fill: 'var(--brand-soft)' }}
                            contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, color: 'var(--ink)', fontSize: 12 }}
                            formatter={(v) => [formatRupiah(Number(v)), 'Nominal']}
                          />
                          <Bar dataKey="nominal" fill="var(--brand)" radius={[6, 6, 0, 0]} maxBarSize={56} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                </div>

                <Card>
                  <SectionHeader
                    title="Aktivitas terbaru"
                    actions={canSection('audit-log') && <Button variant="ghost" size="sm" onClick={() => setSection('audit-log')}>Lihat audit log</Button>}
                  />
                  {data.auditLogs.length === 0 ? (
                    <p className="mt-3 text-sm text-ink-muted">Belum ada aktivitas tercatat.</p>
                  ) : (
                    <ul className="mt-4 grid gap-x-8 gap-y-3 md:grid-cols-2">
                      {data.auditLogs.slice(0, 8).map((log) => (
                        <li key={log.id} className="flex items-center gap-3">
                          <UserAvatar src={data.users.find((u) => u.id === log.actorUserId)?.profilePhotoUrl ?? null} name={log.actorName} className="h-8 w-8 shrink-0" />
                          <p className="min-w-0 flex-1 text-sm">
                            <span className="font-medium text-ink">{log.actorName}</span>{' '}
                            <span className="text-ink-soft">{auditActionLabel(log.action)}</span>
                            <span className="block text-xs tabular-nums text-ink-muted">{new Date(log.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            );
          })()}

          {section === 'pegawai' && (
            selectedEmployeeUserId ? (
              selectedEmployeeUser && selectedEmployeeRecord ? (
                <AdminEmployeeAttendanceDetail
                  employee={selectedEmployeeRecord}
                  user={selectedEmployeeUser}
                  onBack={() => setSelectedEmployeeUserId(null)}
                >
                  {/* Email login = identitas masuk: hanya Admin asli (pegawai delegasi tidak melihat panel ini; server juga menolak). */}
                  {authUser?.role === 'ADMIN' && (
                    <AdminEmployeeLoginEmail employeeId={selectedEmployeeRecord.id} user={selectedEmployeeUser} onChanged={loadData} />
                  )}
                </AdminEmployeeAttendanceDetail>
              ) : (
                <div className="rounded-xl border border-line bg-surface p-6 text-sm text-ink-soft">
                  Data profil pegawai tidak ditemukan.
                </div>
              )
            ) : (
            <div className="space-y-6">
              {can('manage_employees') && <AdminSalesTargetsPanel />}
              <form onSubmit={(event) => handleCreateUser(event, 'PEGAWAI')} className="bg-surface rounded-xl border border-line p-6 max-w-3xl space-y-4">
                <h2 className="font-display text-lg font-bold text-ink">Buat Akun Pegawai</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="au-name" className="block text-xs font-semibold mb-1">Nama Lengkap *</label>
                    <input id="au-name" required value={acctForm.name} onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="au-user" className="block text-xs font-semibold mb-1">Username *</label>
                    <input id="au-user" required value={acctForm.username} onChange={(e) => setAcctForm({ ...acctForm, username: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="au-email" className="block text-xs font-semibold mb-1">Email *</label>
                    <input id="au-email" type="email" required value={acctForm.email} onChange={(e) => setAcctForm({ ...acctForm, email: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="au-pass" className="block text-xs font-semibold mb-1">Password Awal *</label>
                    <input id="au-pass" type="password" required minLength={PASSWORD_MIN_LENGTH} maxLength={128} title={PASSWORD_POLICY_HINT} autoComplete="new-password" value={acctForm.password} onChange={(e) => setAcctForm({ ...acctForm, password: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="au-phone" className="block text-xs font-semibold mb-1">Nomor WhatsApp</label>
                    <PhoneInput id="au-phone" value={acctForm.phone} onValueChange={(value) => setAcctForm({ ...acctForm, phone: value })} />
                  </div>
                  <div>
                    <label htmlFor="au-pos" className="block text-xs font-semibold mb-1">Jabatan</label>
                    <input id="au-pos" value={acctForm.position} onChange={(e) => setAcctForm({ ...acctForm, position: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                </div>
                <button type="submit" className="px-5 py-2 rounded-lg bg-brand text-white text-sm font-semibold">
                  Buat Akun Pegawai
                </button>
              </form>

              <div className="bg-surface rounded-xl border border-line p-6 relative overflow-x-auto">
                <h3 className="font-display text-base font-bold text-ink mb-4">Daftar Pegawai</h3>
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-muted">
                      <th className="py-2 pr-4">Nama</th>
                      <th className="py-2 pr-4">Email</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.users.filter((user) => user.role === 'PEGAWAI').length === 0 ? (
                      <tr key="empty-employees">
                        <td colSpan={4} className="py-6 text-center text-sm text-ink-muted">Belum ada data pegawai.</td>
                      </tr>
                    ) : data.users.filter((user) => user.role === 'PEGAWAI').map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-4">
                          <div className="flex items-center gap-2.5">
                            <UserAvatar src={u.profilePhotoUrl} name={u.name} className="h-8 w-8 shrink-0" />
                            <button
                              type="button"
                              onClick={() => setSelectedEmployeeUserId(u.id)}
                              className="text-left font-semibold text-brand-fg hover:underline"
                            >
                              {u.name}
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs">{u.email}</td>
                        <td className="py-2.5 pr-4">
                          <StatusLabel label={u.isActive ? 'Aktif' : 'Nonaktif'} tone={u.isActive ? 'success' : 'danger'} />
                        </td>
                        <td className="py-2.5">
                          {can('manage_users') && (
                          <button type="button" onClick={() => handleToggleUser(u.id)} className="text-xs font-semibold text-brand-fg hover:underline">
                            {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            )
          )}

          {section === 'konsumen' && selectedCustomer && (
            <div className="space-y-6">
              <CustomerProfile
                customer={selectedCustomer}
                username={selectedCustomerUser?.username || ''}
                accountActive={selectedCustomerUser?.isActive ?? false}
                hasAccount={Boolean(selectedCustomerUser)}
                photoUrl={selectedCustomerUser?.profilePhotoUrl}
                employees={data.employees}
                mode="admin"
                editing={customerEditing}
                onEditingChange={setCustomerEditing}
                onBack={() => { setCustomerEditing(false); setSelectedCustomerId(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                onReload={loadData}
                onNotify={addToast}
              />
              {!customerEditing && (<>
              <ApplicationWorkflowPanel
                mode="admin"
                applications={selectedCustomerApplications}
                customers={[selectedCustomer]}
                documents={data.documents.filter((document) => document.customerId === selectedCustomer.id)}
                surveys={data.surveys.filter((survey) => survey.customerId === selectedCustomer.id)}
                notifications={data.notifications}
                projects={data.projects}
                houseTypes={data.houseTypes}
                houseUnits={data.houseUnits}
                employees={data.employees}
                customerFilterId={selectedCustomer.id}
                allowCreateApplication={
                  !selectedCustomerActiveApplication
                  && !customerHasAkad(selectedCustomerApplications, selectedCustomer.id)
                }
                onReload={loadData}
                onNotify={addToast}
              />
              <section className="rounded-xl border border-line bg-surface p-5">
                <h2 className="font-display text-lg font-bold text-ink">Riwayat Pengajuan & Aktivitas</h2>
                {selectedCustomerApplications.length === 0 ? (
                  <p className="mt-3 text-sm text-ink-muted">Belum ada riwayat pengajuan rumah.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line">
                    {selectedCustomerApplications.map((application) => {
                      const houseType = data.houseTypes.find((house) => house.id === application.houseTypeId);
                      const unit = data.houseUnits.find((entry) => entry.id === application.houseUnitId);
                      const histories = data.applicationHistories.filter((history) => history.applicationId === application.id);
                      return (
                        <li key={application.id} className="py-4">
                          <div className="flex flex-wrap justify-between gap-2">
                            <div>
                              <p className="font-semibold text-brand-fg">{application.applicationNumber} · {houseType?.name || 'Rumah'}{unit ? ` · ${unit.blockCode}` : ''}</p>
                              <p className="mt-1 text-xs text-ink-soft">Diajukan {new Date(application.createdAt).toLocaleString('id-ID')} · Sumber {application.submissionSource || 'KONSUMEN'} · Pembuat {data.users.find((user) => user.id === application.createdByUserId)?.name || application.createdByUserId || '-'}</p>
                            </div>
                            <StatusLabel label={APPLICATION_STAGE_LABELS[application.stage]} tone={application.stage === 'DIBATALKAN' || application.stage === 'PENGAJUAN_DITOLAK' ? 'danger' : 'info'} />
                          </div>
                          {application.cancellationReason && <p className="mt-2 text-sm text-danger">Alasan pembatalan: {application.cancellationReason}</p>}
                          {application.reviewNote && <p className="mt-2 text-sm text-danger">Alasan penolakan: {application.reviewNote}</p>}
                          <ol className="mt-3 space-y-2 border-l border-line pl-4">
                            {histories.sort((left, right) => left.createdAt.localeCompare(right.createdAt)).map((history) => (
                              <li key={history.id} className="text-xs">
                                <p className="font-semibold text-brand-fg">{APPLICATION_STAGE_LABELS[history.stage]} · {new Date(history.createdAt).toLocaleString('id-ID')}</p>
                                <p className="text-ink-soft">{history.note} · {history.changedByName}</p>
                              </li>
                            ))}
                          </ol>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              </>)}
            </div>
          )}

          {section === 'konsumen' && selectedCustomerId && !selectedCustomer && (
            <section role="alert" className="rounded-xl border border-danger/25 bg-danger-soft p-5 text-sm text-danger">
              <p>Data konsumen tidak ditemukan pada daftar terbaru. Data belum dihapus.</p>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => void loadData()} className="rounded-lg border border-danger/30 px-3 py-1.5 font-semibold">Muat ulang</button>
                <button type="button" onClick={() => setSelectedCustomerId(null)} className="rounded-lg border border-line-strong px-3 py-1.5 font-semibold">Kembali ke daftar</button>
              </div>
            </section>
          )}

          {section === 'konsumen' && !selectedCustomerId && customerView === 'create' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-fg">
                    <UserPlus className="h-7 w-7" aria-hidden="true" />
                  </span>
                  <div>
                    <h1 className="font-display text-2xl font-bold text-ink">Input Konsumen & Akun Login</h1>
                    <p className="mt-0.5 text-sm text-ink-muted">Lengkapi data konsumen untuk membuat akun login baru.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeCustomerCreate}
                  className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-brand-fg shadow-card transition-colors hover:bg-canvas"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Kembali ke Daftar Konsumen
                </button>
              </div>

              <form onSubmit={(event) => handleCreateUser(event, 'KONSUMEN')} className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-card">
                <h2 className="font-display text-base font-bold text-ink">Data Konsumen</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="customer-account-name" className="block text-xs font-semibold mb-1">Nama Lengkap *</label>
                    <input id="customer-account-name" required value={acctForm.name} onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="customer-account-employment" className="block text-xs font-semibold mb-1">Pekerjaan *</label>
                    <select id="customer-account-employment" required value={acctForm.employmentType} onChange={(e) => setAcctForm({ ...acctForm, employmentType: e.target.value as CustomerEmploymentType })} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm">
                      <option value="KARYAWAN_PNS">Karyawan Tetap / PNS</option>
                      <option value="WIRASWASTA">Wiraswasta</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="customer-account-marital" className="block text-xs font-semibold mb-1">Status Pernikahan *</label>
                    <select id="customer-account-marital" required value={acctForm.maritalStatus} onChange={(e) => setAcctForm({ ...acctForm, maritalStatus: e.target.value as CustomerMaritalStatus })} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm">
                      <option value="MENIKAH">Menikah</option>
                      <option value="BELUM_MENIKAH_CERAI">Belum Menikah / Cerai</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="customer-account-phone" className="block text-xs font-semibold mb-1">Nomor HP / WhatsApp *</label>
                    <PhoneInput id="customer-account-phone" required value={acctForm.phone} onValueChange={(value) => setAcctForm({ ...acctForm, phone: value })} />
                  </div>
                  <div>
                    <label htmlFor="customer-account-employee" className="block text-xs font-semibold mb-1">Marketing Pendamping *</label>
                    <select id="customer-account-employee" required value={acctForm.employeeId} onChange={(e) => setAcctForm({ ...acctForm, employeeId: e.target.value })} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm">
                      <option value="">Pilih Marketing Pendamping</option>
                      {data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} — {employee.position}{employee.isActive ? '' : ' (Nonaktif)'}</option>)}
                    </select>
                    {data.employees.length === 0 && (
                      <p className="mt-1 text-xs text-danger">Belum ada pegawai terdaftar.</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="customer-account-source" className="block text-xs font-semibold mb-1">Sumber Informasi</label>
                    <select id="customer-account-source" value={acctForm.leadSource} onChange={(e) => setAcctForm({ ...acctForm, leadSource: e.target.value })} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm">
                      <option value="WEBSITE">Website</option>
                      <option value="WHATSAPP">WhatsApp</option>
                      <option value="MEDIA_SOSIAL">Media Sosial</option>
                      <option value="REFERENSI">Referensi</option>
                      <option value="WALK_IN">Datang Langsung</option>
                      <option value="LAINNYA">Lainnya</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="customer-account-notes" className="block text-xs font-semibold mb-1">Keterangan</label>
                  <textarea id="customer-account-notes" rows={2} value={acctForm.customerNotes} onChange={(e) => setAcctForm({ ...acctForm, customerNotes: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                </div>

                <h2 className="border-t border-line pt-5 font-display text-base font-bold text-ink">Akun Login</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="customer-account-username" className="block text-xs font-semibold mb-1">Username *</label>
                    <input id="customer-account-username" required minLength={3} maxLength={60} pattern="[a-zA-Z0-9._\-]+" autoComplete="off" value={acctForm.username} onChange={(e) => setAcctForm({ ...acctForm, username: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" aria-describedby="customer-username-availability" />
                    <p
                      id="customer-username-availability"
                      role="status"
                      aria-live="polite"
                      className={`mt-1 text-xs ${
                        usernameAvailability.status === 'available' ? 'text-success'
                          : usernameAvailability.status === 'taken' || usernameAvailability.status === 'error' ? 'text-danger'
                            : 'text-ink-muted'
                      }`}
                    >
                      {usernameAvailability.status === 'idle'
                        ? 'Masukkan username untuk memeriksa ketersediaan.'
                        : usernameAvailability.status === 'checking'
                          ? 'Memeriksa username...'
                          : usernameAvailability.message}
                    </p>
                  </div>
                  <div>
                    <label htmlFor="customer-account-email" className="block text-xs font-semibold mb-1">Email *</label>
                    <input id="customer-account-email" type="email" required value={acctForm.email} onChange={(e) => setAcctForm({ ...acctForm, email: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="customer-account-password" className="block text-xs font-semibold mb-1">Password Awal *</label>
                    <input id="customer-account-password" type="password" required minLength={PASSWORD_MIN_LENGTH} maxLength={128} title={PASSWORD_POLICY_HINT} autoComplete="new-password" value={acctForm.password} onChange={(e) => setAcctForm({ ...acctForm, password: e.target.value })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
                  <button
                    type="button"
                    onClick={closeCustomerCreate}
                    disabled={creatingCustomer}
                    className="rounded-xl border border-line-strong bg-surface px-5 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={usernameAvailability.status !== 'available' || creatingCustomer}
                    className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creatingCustomer ? 'Membuat Akun...' : 'Buat Akun Konsumen'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {section === 'konsumen' && !selectedCustomerId && customerView === 'list' && (() => {
            const openCustomer = (customer: Customer, edit = false) => {
              setSelectedCustomerId(customer.id);
              setCustomerEditing(edit);
              setSaleForm((previous) => ({ ...previous, customerId: customer.id, employeeId: customer.employeeId }));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            };
            const firstRow = filteredCustomers.length === 0 ? 0 : (customerPage - 1) * customerPageSize + 1;
            const lastRow = Math.min(customerPage * customerPageSize, filteredCustomers.length);
            const pageNumbers = Array.from({ length: customerPageCount }, (_, index) => index + 1)
              .filter((page) => Math.abs(page - customerPage) <= 2 || page === 1 || page === customerPageCount);
            const inputClass = 'w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-sm text-ink-soft shadow-card focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/10';
            const headCell = 'px-3 py-3 text-xs font-semibold uppercase tracking-wide';

            // Terisi otomatis dari pengajuan yang sudah mencapai tahap Akad (termasuk yang sudah Serah Terima).
            const akadApplications = data.applications
              .filter((application) => application.stage === 'AKAD' || application.stage === 'SERAH_TERIMA')
              .sort((left, right) => (right.akadDate || right.updatedAt).localeCompare(left.akadDate || left.updatedAt));
            const akadLimit = 5;
            const visibleAkad = akadShowAll ? akadApplications : akadApplications.slice(0, akadLimit);
            const commissionRows = buildAkadCommissionRows({
              applications: akadApplications,
              customers: data.customers,
              employees: data.employees,
              houseUnits: data.houseUnits,
              houseTypes: data.houseTypes,
              sales: data.sales,
              commissions: data.commissions,
              commissionPayments: data.commissionPayments || [],
            });

            return (
              <div className="space-y-8">
                {/* Header + filter */}
                <div className="flex flex-col gap-5 2xl:flex-row 2xl:items-start 2xl:justify-between">
                  <div className="flex items-center gap-4">
                    <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-fg">
                      <Users className="h-8 w-8" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl sm:whitespace-nowrap">Daftar Konsumen</h1>
                      <p className="mt-1 text-sm text-ink-muted sm:whitespace-nowrap">Kelola seluruh data konsumen perumahan</p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="relative block">
                        <span className="sr-only">Cari nama, telepon, username, atau email</span>
                        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                        <input
                          type="search"
                          aria-label="Cari nama, telepon, username, atau email"
                          placeholder="Cari nama, HP, username"
                          value={customerSearch}
                          onChange={(event) => { setCustomerSearch(event.target.value); setCustomerPage(1); }}
                          className={`${inputClass} pl-10`}
                        />
                      </label>
                      <label className="relative block">
                        <span className="sr-only">Filter Marketing PJ</span>
                        <select aria-label="Filter Marketing PJ" value={customerMarketingFilter} onChange={(event) => { setCustomerMarketingFilter(event.target.value); setCustomerPage(1); }} className={`${inputClass} appearance-none pr-10`}>
                          <option value="SEMUA">Semua Marketing PJ</option>
                          {data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                      </label>
                      <label className="relative block">
                        <span className="sr-only">Filter progres konsumen</span>
                        <select aria-label="Filter progres konsumen" value={customerProgressFilter} onChange={(event) => { setCustomerProgressFilter(event.target.value); setCustomerPage(1); }} className={`${inputClass} appearance-none pr-10`}>
                          <option value="SEMUA">Semua Progress</option>
                          <option value="BELUM_ADA">Belum Ada Pengajuan</option>
                          <option value="SURVEI">Survei</option>
                          {Object.entries(APPLICATION_STAGE_LABELS)
                            .filter(([stage]) => !isAkadLockedStage(stage as ApplicationStage))
                            .map(([stage, label]) => <option key={stage} value={stage}>{label}</option>)}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                      </label>
                      <label className="block rounded-xl border border-line bg-surface px-4 py-2 shadow-card">
                        <span className="block text-xs font-semibold text-ink-soft">Dari</span>
                        <input type="date" aria-label="Tanggal pendaftaran dari" value={customerStartDate} max={customerEndDate || undefined} onChange={(event) => { setCustomerStartDate(event.target.value); setCustomerPage(1); }} className="mt-0.5 block w-full bg-transparent text-sm text-ink-soft focus:outline-none" />
                      </label>
                      <label className="block rounded-xl border border-line bg-surface px-4 py-2 shadow-card">
                        <span className="block text-xs font-semibold text-ink-soft">Sampai</span>
                        <input type="date" aria-label="Tanggal pendaftaran sampai" value={customerEndDate} min={customerStartDate || undefined} onChange={(event) => { setCustomerEndDate(event.target.value); setCustomerPage(1); }} className="mt-0.5 block w-full bg-transparent text-sm text-ink-soft focus:outline-none" />
                      </label>
                      <label className="relative block">
                        <span className="sr-only">Urutkan konsumen</span>
                        <select aria-label="Urutkan konsumen" value={customerSort} onChange={(event) => { setCustomerSort(event.target.value as typeof customerSort); setCustomerPage(1); }} className={`${inputClass} h-full appearance-none pr-10`}>
                          <option value="newest">Pendaftaran terbaru</option>
                          <option value="oldest">Pendaftaran terlama</option>
                          <option value="name">Nama A–Z</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                      </label>
                    </div>
                    {can('manage_customers', 'manage_users') && (
                    <button
                      type="button"
                      onClick={openCustomerCreate}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-strong"
                    >
                      <Plus className="h-5 w-5" aria-hidden="true" /> Tambah Konsumen
                    </button>
                    )}
                  </div>
                </div>

                {/* Tabel Daftar Konsumen */}
                <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                  <div className="relative overflow-x-auto">
                    <table className="w-full min-w-[1000px] text-left text-sm">
                      <thead className="border-b border-line bg-canvas text-ink-muted">
                        <tr>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">No.</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Nama Konsumen</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">HP / Email</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Marketing PJ</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Sumber Informasi</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Progres</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Tanggal Pendaftaran</span></th>
                          <th className={`${headCell} text-center`}><span className="inline-flex items-center gap-1.5"><Settings className="h-4 w-4" aria-hidden="true" />Aksi</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {pagedCustomers.map((c, index) => {
                          const emp = data.employees.find((e) => e.id === c.employeeId);
                          const user = data.users.find((entry) => entry.id === c.userId);
                          const progress = customerProgress(c);
                          const progressDanger = progress.value === 'PENGAJUAN_DITOLAK' || progress.value === 'SLIK_TIDAK_LOLOS' || progress.value === 'DIBATALKAN';
                          return (
                            <tr key={c.id} className="transition-colors hover:bg-canvas/70">
                              <td className="px-3 py-4 text-ink-soft">{(customerPage - 1) * customerPageSize + index + 1}</td>
                              <td className="px-3 py-4">
                                <button type="button" onClick={() => openCustomer(c)} className="flex items-center gap-3 text-left font-semibold text-brand-fg hover:underline">
                                  <UserAvatar src={user?.profilePhotoUrl} name={c.name} className="h-10 w-10 shrink-0" />
                                  {c.name}
                                </button>
                              </td>
                              <td className="min-w-[160px] px-3 py-4 text-xs leading-5 text-ink-soft">
                                <span className="block">{c.phone || '-'} ·</span>
                                <span className="block break-all">{c.email || '-'}</span>
                              </td>
                              <td className="min-w-[120px] px-3 py-4 text-ink-soft">{emp?.name || c.employeeId || '-'}</td>
                              <td className="px-3 py-4 text-ink-soft">{c.leadSource || '-'}</td>
                              <td className="px-3 py-4 text-xs">
                                <span className="flex items-center gap-2 whitespace-nowrap font-medium text-ink-soft">
                                  {progressDanger
                                    ? <CircleX className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
                                    : <Clock className="h-4 w-4 shrink-0 text-brand-fg" aria-hidden="true" />}
                                  {progress.label}
                                </span>
                                {user && (
                                  <button
                                    type="button"
                                    disabled={!can('manage_users')}
                                    title={user.isActive ? 'Klik untuk menonaktifkan akun' : 'Klik untuk mengaktifkan akun'}
                                    onClick={() => {
                                      if (window.confirm(`${user.isActive ? 'Nonaktifkan' : 'Aktifkan'} akun login ${c.name}?`)) void handleToggleUser(user.id);
                                    }}
                                    className="mt-1.5 flex items-center gap-2 whitespace-nowrap font-medium text-ink-soft hover:underline"
                                  >
                                    {user.isActive
                                      ? <CircleCheck className="h-4 w-4 shrink-0 fill-success text-white" aria-hidden="true" />
                                      : <CircleX className="h-4 w-4 shrink-0 fill-danger text-white" aria-hidden="true" />}
                                    {user.isActive ? 'Akun Aktif' : 'Akun Nonaktif'}
                                  </button>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-4 text-ink-soft">{new Date(c.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' })}</td>
                              <td className="px-3 py-4">
                                <div className="flex items-center justify-center gap-2">
                                  <button type="button" title="Lihat detail konsumen" aria-label={`Lihat detail ${c.name}`} onClick={() => openCustomer(c)} className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white shadow-card transition-colors hover:bg-brand-strong">
                                    <Eye className="h-4 w-4" aria-hidden="true" />
                                  </button>
                                  {can('manage_customers') && (<>
                                  <button type="button" title="Edit data konsumen" aria-label={`Edit ${c.name}`} onClick={() => openCustomer(c, true)} className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white shadow-card transition-colors hover:bg-brand">
                                    <SquarePen className="h-4 w-4" aria-hidden="true" />
                                  </button>
                                  <button type="button" title="Arsipkan konsumen" aria-label={`Arsipkan ${c.name}`} onClick={() => setDeleteCustTarget(c)} className="flex h-9 w-9 items-center justify-center rounded-lg bg-danger text-white shadow-card transition-colors hover:bg-danger/90">
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                  </button>
                                  </>)}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {pagedCustomers.length === 0 && <tr><td colSpan={8} className="py-10 text-center text-sm text-ink-muted">Tidak ada konsumen yang cocok dengan filter.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4 text-sm">
                    <p className="flex items-center gap-2 text-ink-soft">
                      <List className="h-4 w-4 text-brand-fg" aria-hidden="true" />
                      Menampilkan {firstRow} – {lastRow} dari {filteredCustomers.length} data
                    </p>
                    <nav aria-label="Navigasi halaman konsumen" className="flex items-center gap-2">
                      <button type="button" disabled={customerPage <= 1} onClick={() => setCustomerPage((page) => page - 1)} className="rounded-xl bg-canvas px-4 py-2 font-medium text-ink-soft transition-colors hover:bg-line disabled:cursor-not-allowed disabled:opacity-60">Sebelumnya</button>
                      {pageNumbers.map((page, index) => (
                        <React.Fragment key={page}>
                          {index > 0 && page - pageNumbers[index - 1] > 1 && <span className="px-1 text-ink-muted">…</span>}
                          <button
                            type="button"
                            aria-current={page === customerPage ? 'page' : undefined}
                            onClick={() => setCustomerPage(page)}
                            className={`h-9 min-w-9 rounded-xl px-3 font-semibold transition-colors ${page === customerPage ? 'bg-brand text-white shadow-card' : 'bg-canvas text-ink-soft hover:bg-line'}`}
                          >
                            {page}
                          </button>
                        </React.Fragment>
                      ))}
                      <button type="button" disabled={customerPage >= customerPageCount} onClick={() => setCustomerPage((page) => page + 1)} className="rounded-xl bg-canvas px-4 py-2 font-medium text-ink-soft transition-colors hover:bg-line disabled:cursor-not-allowed disabled:opacity-60">Berikutnya</button>
                    </nav>
                  </div>
                </div>

                {/* Daftar Konsumen Sudah Akad */}
                <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
                  <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-4">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-white">
                        <CircleCheck className="h-6 w-6" aria-hidden="true" />
                      </span>
                      <div>
                        <h2 className="font-display text-2xl font-bold text-ink">Daftar Konsumen Sudah Akad</h2>
                        <p className="mt-1 text-sm text-ink-soft">Konsumen otomatis masuk ke daftar ini ketika pengajuannya mencapai tahap Akad.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAkadShowAll((value) => !value)}
                      disabled={akadApplications.length <= akadLimit}
                      title={akadApplications.length <= akadLimit ? 'Semua data sudah ditampilkan' : undefined}
                      aria-expanded={akadShowAll}
                      className="inline-flex items-center gap-2 rounded-full bg-success-soft px-4 py-2 text-sm font-semibold text-success transition-colors hover:bg-success-soft disabled:cursor-default disabled:hover:bg-success-soft"
                    >
                      <CircleCheck className="h-5 w-5 fill-success text-white" aria-hidden="true" />
                      {akadShowAll ? 'Tampilkan Ringkas' : 'Lihat Semua'}
                    </button>
                  </div>
                  <div className="relative overflow-x-auto rounded-xl border border-line">
                    <table className="w-full min-w-[920px] text-left text-sm">
                      <thead className="border-b border-line bg-canvas text-ink-muted">
                        <tr>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">No.</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Nama Konsumen</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">NIK</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Blok Rumah</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Nama Proyek</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Marketing PJ</span></th>
                          <th className={headCell}><span className="inline-flex items-center gap-1.5">Status Komisi</span></th>
                          <th className={`${headCell} text-center`}><span className="inline-flex items-center gap-1.5"><Settings className="h-4 w-4" aria-hidden="true" />Aksi</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {visibleAkad.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-sm text-ink-muted">Belum ada konsumen yang mencapai tahap Akad.</td>
                          </tr>
                        ) : visibleAkad.map((application, index) => {
                          const customer = data.customers.find((entry) => entry.id === application.customerId);
                          const customerUser = customer ? data.users.find((entry) => entry.id === customer.userId) : undefined;
                          const unit = data.houseUnits.find((entry) => entry.id === application.houseUnitId);
                          const project = data.projects.find((entry) => entry.id === application.projectId);
                          const marketing = data.employees.find((entry) => entry.id === (application.employeeId || customer?.employeeId));
                          const row = commissionRows.find((entry) => entry.application.id === application.id);
                          const paid = row?.commission?.status === 'DIBAYARKAN';
                          const displayName = customer?.name || application.applicantName;
                          return (
                            <tr key={application.id} className="transition-colors hover:bg-canvas/70">
                              <td className="px-4 py-4 text-ink-soft">{index + 1}</td>
                              <td className="px-4 py-4">
                                {customer ? (
                                  <button type="button" title="Buka profil konsumen" onClick={() => openCustomer(customer)} className="flex items-center gap-3 text-left font-semibold text-brand-fg hover:underline">
                                    <UserAvatar src={customerUser?.profilePhotoUrl} name={displayName} className="h-11 w-11 shrink-0" />
                                    {displayName}
                                  </button>
                                ) : (
                                  <span className="flex items-center gap-3 font-semibold text-brand-fg">
                                    <UserAvatar name={displayName} className="h-11 w-11 shrink-0" />
                                    {displayName}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-4 font-mono text-ink-soft">{customer?.nik || '-'}</td>
                              <td className="px-4 py-4 text-ink-soft">{unit?.blockCode || '-'}</td>
                              <td className="px-4 py-4 text-ink-soft">{project?.name || '-'}</td>
                              <td className="px-4 py-4">
                                {marketing ? (
                                  <button
                                    type="button"
                                    title="Buka profil Marketing PJ"
                                    onClick={() => {
                                      setSelectedCustomerId(null);
                                      setSelectedEmployeeUserId(marketing.userId);
                                      setSection('pegawai');
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                    className="text-left text-ink-soft hover:underline"
                                  >
                                    {marketing.name}
                                  </button>
                                ) : '-'}
                              </td>
                              <td className="px-4 py-4">
                                <button
                                  type="button"
                                  title="Buka Manajemen Komisi"
                                  onClick={() => { setSection('komisi'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                                  className={`rounded-full px-3 py-1 text-sm font-semibold ${paid ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}
                                >
                                  {paid ? 'Dibayarkan' : 'Belum dibayarkan'}
                                </button>
                              </td>
                              <td className="px-4 py-4">
                                <div className="flex justify-center">
                                  {customer ? (
                                    <button type="button" title="Lihat detail konsumen" aria-label={`Lihat detail ${displayName}`} onClick={() => openCustomer(customer)} className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white shadow-card transition-colors hover:bg-brand-strong">
                                      <Eye className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                  ) : <span className="text-ink-muted">-</span>}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-4 flex items-center gap-2 px-2 text-sm text-ink-soft">
                    <List className="h-4 w-4 text-brand-fg" aria-hidden="true" />
                    Menampilkan {visibleAkad.length === 0 ? 0 : 1} – {visibleAkad.length} dari {akadApplications.length} data
                  </p>
                </section>
              </div>
            );
          })()}

          {section === 'produk' && (
            <div className="space-y-6">
              <AdminHouseTypePanel
                houseTypes={data.houseTypes}
                onNotify={addToast}
                onSaved={async () => { await Promise.all([loadData(), refreshPublicData()]); }}
              />

              <div className="bg-surface rounded-xl border border-line p-6 space-y-4">
                <h3 className="font-display text-base font-bold text-ink">Tambah & Kelola Unit Rumah</h3>
                <form onSubmit={handleAddUnit} className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Kode blok" htmlFor="unit-block" required>
                    <Input id="unit-block" required placeholder="cth: Blok C-01" value={newUnitForm.blockCode} onChange={(e) => setNewUnitForm({ ...newUnitForm, blockCode: e.target.value })} />
                  </Field>
                  <Field label="Tipe rumah" htmlFor="unit-type">
                    <Select id="unit-type" value={newUnitForm.houseTypeId} onChange={(e) => setNewUnitForm({ ...newUnitForm, houseTypeId: e.target.value })}>
                      {data.houseTypes.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Harga unit (Rp)" htmlFor="unit-price" hint="Kosongkan (0) untuk mengikuti harga tipe.">
                    <NumberInput id="unit-price" min={0} inputMode="numeric" value={newUnitForm.price} onValueChange={(price) => setNewUnitForm({ ...newUnitForm, price })} className="tabular-nums" />
                  </Field>
                  <Button type="submit" icon={Plus} className="lg:mb-6">Tambah unit</Button>
                </form>
                <div className="relative overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-line text-xs text-ink-muted">
                        <th className="py-2 pr-4">Blok</th>
                        <th className="py-2 pr-4">Tipe Rumah</th>
                        <th className="py-2 pr-4">Harga</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {data.houseUnits.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2 pr-4 font-semibold">{u.blockCode}</td>
                          <td className="py-2 pr-4">{data.houseTypes.find((h) => h.id === u.houseTypeId)?.name || '-'}</td>
                          <td className="py-2 pr-4">{u.price > 0 ? formatRupiah(u.price) : 'Sesuai Tipe'}</td>
                          <td className="py-2">
                            <Badge tone={u.status === 'TERSEDIA' ? 'success' : u.status === 'TERJUAL' ? 'neutral' : 'warning'}>
                              {u.status === 'TERSEDIA' ? 'Tersedia' : u.status === 'TERJUAL' ? 'Terjual' : 'Dipesan'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {section === 'konsumen' && !selectedCustomerId && customerManagerTab === 'applications' && (
            <div className="space-y-6">
              <div className="bg-surface rounded-xl border border-line p-6 relative overflow-x-auto">
                <h2 className="font-display text-lg font-bold text-ink mb-4">Manajemen Pengajuan & Proses KPR</h2>
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-muted">
                      <th className="py-2 pr-4">No Pengajuan</th>
                      <th className="py-2 pr-4">Pemohon</th>
                      <th className="py-2 pr-4">Tahap Saat Ini</th>
                      <th className="py-2 pr-4">Status Bank / KPR</th>
                      <th className="py-2">Perbarui</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.applications.map((a) => (
                      <tr key={a.id}>
                        <td className="py-3 pr-4 font-mono text-xs font-semibold">{a.applicationNumber}</td>
                        <td className="py-3 pr-4 font-semibold text-brand-fg">{a.applicantName}</td>
                        <td className="py-3 pr-4 text-xs">{APPLICATION_STAGE_LABELS[a.stage]}</td>
                        <td className="py-3 pr-4 text-xs">{a.bankApprovalStatus}</td>
                        <td className="py-3 flex flex-wrap gap-2">
                          <select
                            aria-label={`Ubah tahap ${a.applicationNumber}`}
                            value={a.stage}
                            onChange={(e) => requestStageUpdate(a, e.target.value as ApplicationStage, a.bankApprovalStatus)}
                            className="rounded border border-line-strong px-2 py-1 text-xs bg-surface"
                          >
                            {[...new Set([...APPLICATION_STAGE_ORDER, 'DIBATALKAN' as ApplicationStage, a.stage])].map((st) => (
                              <option key={st} value={st}>{APPLICATION_STAGE_LABELS[st]}</option>
                            ))}
                          </select>
                          <select
                            aria-label={`Ubah status KPR ${a.applicationNumber}`}
                            value={a.bankApprovalStatus}
                            onChange={(e) => requestStageUpdate(a, a.stage, e.target.value as Application['bankApprovalStatus'])}
                            className="rounded border border-line-strong px-2 py-1 text-xs bg-surface"
                          >
                            <option value="BELUM_DIAJUKAN">BELUM DIAJUKAN</option>
                            <option value="DALAM_PROSES">DALAM PROSES</option>
                            <option value="DISETUJUI">DISETUJUI</option>
                            <option value="DITOLAK">DITOLAK</option>
                          </select>
                          <a
                            href={buildWhatsappFallbackUrl(
                              a.applicantPhone,
                              `Halo ${a.applicantName}, berikut pembaruan pengajuan rumah ${a.applicationNumber} (${APPLICATION_STAGE_LABELS[a.stage]}) dari PT Handayani Citra Khatulistiwa.`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 rounded border border-success text-success text-xs font-semibold hover:bg-success-soft whitespace-nowrap"
                          >
                            Kirim WA
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

            </div>
          )}

          {section === 'konsumen' && !selectedCustomerId && customerManagerTab === 'documents' && (
            <div className="bg-surface rounded-xl border border-line p-6">
              <h2 className="font-display text-lg font-bold text-ink mb-4">Verifikasi Dokumen Konsumen</h2>
              {data.documents.length === 0 ? (
                <EmptyState title="Belum Ada Dokumen Diunggah" description="Dokumen KTP, KK, dan slip gaji yang diunggah konsumen akan muncul di sini." />
              ) : (
                <div className="relative overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-line text-xs text-ink-muted">
                        <th className="py-2 pr-4">Kategori</th>
                        <th className="py-2 pr-4">Nama Berkas</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2">Tindakan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.documents.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2.5 pr-4 font-semibold">{DOCUMENT_CATEGORY_LABELS[d.category] || d.category}</td>
                          <td className="py-2.5 pr-4">{d.originalName}</td>
                          <td className="py-2.5 pr-4">
                            {d.status}
                            {d.reviewNote && <p className="mt-1 text-xs text-ink-muted">{d.reviewNote}</p>}
                            {d.verifiedByName && <p className="mt-1 text-xs text-ink-muted">Diproses oleh {d.verifiedByName}{d.verifiedAt ? ` · ${new Date(d.verifiedAt).toLocaleString('id-ID')}` : ''}</p>}
                          </td>
                          <td className="py-2.5">
                            <div className="flex flex-wrap items-center gap-3">
                              <button type="button" onClick={() => openDocument({ url: `/api/documents/${d.id}/file`, fileName: d.originalName, mimeType: d.mimeType, title: DOCUMENT_CATEGORY_LABELS[d.category] || d.category })} className="text-xs font-semibold text-brand-fg hover:underline">Preview</button>
                              {d.status === 'TERVERIFIKASI' ? (
                                <>
                                  <span className="text-xs font-semibold text-success">Diterima · terkunci</span>
                                  
                                </>
                              ) : (
                                <>
                                  <button type="button" onClick={() => handleVerifyDoc(d.id, 'TERVERIFIKASI')} className="text-xs font-semibold text-success hover:underline">Terima</button>
                                  <button type="button" disabled={(documentReviewNotes[d.id] || '').trim().length < 5} onClick={() => handleVerifyDoc(d.id, 'PERLU_REVISI')} className="text-xs font-semibold text-danger hover:underline disabled:opacity-50">Tolak</button>
                                </>
                              )}
                            </div>
                            {(
                              <input
                                aria-label={`Keterangan penolakan ${d.originalName}`}
                                value={documentReviewNotes[d.id] || ''}
                                onChange={(event) => setDocumentReviewNotes((previous) => ({ ...previous, [d.id]: event.target.value }))}
                                placeholder="Keterangan wajib bila ditolak"
                                className="mt-2 w-full rounded border border-line-strong px-2 py-1 text-xs"
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {section === 'konsumen' && !selectedCustomerId && customerManagerTab === 'sales' && (
            <div className="space-y-6">
              <form onSubmit={handleCreateSale} className="bg-surface rounded-xl border border-line p-6 max-w-3xl space-y-4">
                <h2 className="font-display text-lg font-bold text-ink">Catat Transaksi Penjualan Unit</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <select required value={saleForm.customerId} onChange={(e) => setSaleForm({ ...saleForm, customerId: e.target.value })} className="rounded-lg border border-line-strong px-3 py-2 text-sm bg-surface">
                    <option value="">Pilih Konsumen</option>
                    {data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <select required value={saleForm.employeeId} onChange={(e) => setSaleForm({ ...saleForm, employeeId: e.target.value })} className="rounded-lg border border-line-strong px-3 py-2 text-sm bg-surface">
                    <option value="">Pilih Marketing</option>
                    {data.employees.map((em) => <option key={em.id} value={em.id}>{em.name}</option>)}
                  </select>
                  <select required value={saleForm.houseUnitId} onChange={(e) => setSaleForm({ ...saleForm, houseUnitId: e.target.value })} className="rounded-lg border border-line-strong px-3 py-2 text-sm bg-surface">
                    <option value="">Pilih Unit Tersedia/Dipesan</option>
                    {data.houseUnits.filter((u) => u.status !== 'TERJUAL').map((u) => <option key={u.id} value={u.id}>{u.blockCode}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="sl-deal" className="block text-xs font-semibold mb-1">Harga Deal (IDR)</label>
                    <NumberInput id="sl-deal" required min={1} emptyWhenZero value={saleForm.dealPrice} onValueChange={(dealPrice) => setSaleForm({ ...saleForm, dealPrice })} className="tabular-nums" />
                  </div>
                  <div>
                    <label htmlFor="sl-bf" className="block text-xs font-semibold mb-1">Booking Fee Dibayar</label>
                    <NumberInput id="sl-bf" min={0} value={saleForm.bookingFeePaid} onValueChange={(bookingFeePaid) => setSaleForm({ ...saleForm, bookingFeePaid })} className="tabular-nums" />
                  </div>
                  <div>
                    <label htmlFor="sl-meth" className="block text-xs font-semibold mb-1">Metode</label>
                    <select id="sl-meth" value={saleForm.paymentMethod} onChange={(e) => setSaleForm({ ...saleForm, paymentMethod: e.target.value as 'KPR' | 'CASH_KERAS' | 'CASH_BERTAHAP' })} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm bg-surface">
                      <option value="KPR">KPR</option>
                      <option value="CASH_KERAS">Cash Keras</option>
                      <option value="CASH_BERTAHAP">Cash Bertahap</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="sl-comm" className="block text-xs font-semibold mb-1">Komisi (%)</label>
                    <NumberInput id="sl-comm" step="0.1" min={0} value={saleForm.commissionRuleValue} onValueChange={(commissionRuleValue) => setSaleForm({ ...saleForm, commissionRuleValue })} className="tabular-nums" />
                  </div>
                </div>
                <button type="submit" className="px-5 py-2 rounded-lg bg-brand text-white text-sm font-semibold">Simpan Penjualan</button>
              </form>

              <div className="bg-surface rounded-xl border border-line p-6 relative overflow-x-auto">
                <h3 className="font-display text-base font-bold text-ink mb-4">Riwayat Penjualan</h3>
                {flaggedSales.length > 0 && (
                  <div className="mb-4">
                    <Alert tone="warning" title={`${flaggedSales.length} penjualan perlu diperiksa`}>
                      Booking fee atau total pembayaran melebihi harga deal ({flaggedSales.map((s) => s.saleNumber).join(', ')}).
                      Kemungkinan salah input nominal; piutang penjualan tersebut dihitung Rp 0 sampai datanya dikoreksi.
                    </Alert>
                  </div>
                )}
                {data.sales.length === 0 ? (
                  <p className="text-sm text-ink-muted">Belum ada penjualan tercatat.</p>
                ) : (
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-line text-xs text-ink-muted">
                        <th className="py-2 pr-4">No Transaksi</th>
                        <th className="py-2 pr-4">Tanggal</th>
                        <th className="py-2 pr-4">Harga Deal</th>
                        <th className="py-2 pr-4">Booking Fee</th>
                        {canSeeBalances && <th className="py-2 pr-4">Terbayar</th>}
                        {canSeeBalances && <th className="py-2 pr-4">Sisa Piutang</th>}
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {data.sales.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2.5 pr-4 font-mono font-semibold">{s.saleNumber}</td>
                          <td className="py-2.5 pr-4">{s.saleDate}</td>
                          <td className="py-2.5 pr-4 font-semibold">{formatRupiah(s.dealPrice)}</td>
                          <td className={cn('py-2.5 pr-4', s.bookingFeePaid > s.dealPrice && 'font-semibold text-danger')}>{formatRupiah(s.bookingFeePaid)}</td>
                          {canSeeBalances && <td className="py-2.5 pr-4">{balanceBySale.has(s.id) ? formatRupiah(balanceBySale.get(s.id)!.paid) : '—'}</td>}
                          {canSeeBalances && (
                            <td className="py-2.5 pr-4 font-semibold">
                              {balanceBySale.has(s.id) ? formatRupiah(balanceBySale.get(s.id)!.receivable) : '—'}
                            </td>
                          )}
                          <td className="py-2.5">
                            {s.status}
                            {saleIssueText(balanceBySale.get(s.id)?.issues ?? [], s.bookingFeePaid > s.dealPrice) && (
                              <span className="mt-1 block text-xs font-semibold text-danger">
                                {saleIssueText(balanceBySale.get(s.id)?.issues ?? [], s.bookingFeePaid > s.dealPrice)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {section === 'komisi' && (() => {
            const akadRows = buildAkadCommissionRows({
              applications: data.applications,
              customers: data.customers,
              employees: data.employees,
              houseUnits: data.houseUnits,
              houseTypes: data.houseTypes,
              sales: data.sales,
              commissions: data.commissions,
              commissionPayments: data.commissionPayments || [],
            });
            return (
              <div className="space-y-6">
                <AkadCommissionPanel
                  rows={akadRows}
                  onReload={loadData}
                  onNotify={addToast}
                  onOpenCustomer={(customerId) => {
                    setSelectedEmployeeUserId(null);
                    setSelectedCustomerId(customerId);
                    setSection('konsumen');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onOpenEmployee={(employee) => {
                    setSelectedCustomerId(null);
                    setSelectedEmployeeUserId(employee.userId);
                    setSection('pegawai');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                />
              </div>
            );
          })()}

          {section === 'keuangan' && (
            <div className="space-y-6">
              <FinanceSummaryCards
                metrics={data.metrics}
                pendingTransactionsCount={data.metrics.pendingTransactionsCount}
                onOpen={setSection}
                canOpen={(target) => target !== 'keuangan' && canSection(target)}
              />
              <p className="text-xs text-ink-muted">Total {data.financialTransactions.length} transaksi di buku kas.</p>

              <FinanceRequestReview onChanged={loadData} />

              {data.sales.some((s) => s.status !== 'DIBATALKAN' || cancelledWithDp.has(s.id)) && (
                <div className="bg-surface rounded-xl border border-line p-6 relative overflow-x-auto">
                  <h2 className="font-display text-lg font-bold text-ink mb-1">Piutang per Penjualan</h2>
                  <p className="text-xs text-ink-muted mb-4">Piutang = harga rumah − uang konsumen yang sudah diterima (DP/booking fee + pemasukan terverifikasi yang terhubung ke penjualan). DP dari Marketing baru dihitung setelah diverifikasi.</p>
                  {flaggedSales.length > 0 && (
                    <div className="mb-4">
                      <Alert tone="warning" title={`${flaggedSales.length} penjualan perlu diperiksa`}>
                        Booking fee atau total pembayaran melebihi harga deal ({flaggedSales.map((s) => s.saleNumber).join(', ')}).
                        Kemungkinan salah input nominal; piutang penjualan tersebut dihitung Rp 0 sampai datanya dikoreksi.
                      </Alert>
                    </div>
                  )}
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-line text-xs text-ink-muted">
                        <th className="py-2 pr-4">No Transaksi</th>
                        <th className="py-2 pr-4">Nama Konsumen</th>
                        <th className="py-2 pr-4">DP Terbayar</th>
                        <th className="py-2 pr-4">Piutang</th>
                        <th className="py-2 pr-4">Status</th>
                        {can('manage_sales') && <th className="py-2"><span className="sr-only">Aksi</span></th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {data.sales.filter((s) => s.status !== 'DIBATALKAN' || cancelledWithDp.has(s.id)).map((s) => {
                        if (s.status === 'DIBATALKAN') {
                          const dpTx = data.financialTransactions.filter((t) => t.saleId === s.id && t.type === 'PEMASUKAN' && t.categoryId === DOWN_PAYMENT_CATEGORY.id);
                          const kept = dpTx.filter((t) => t.verificationStatus === 'TERVERIFIKASI');
                          const waiting = dpTx.filter((t) => t.verificationStatus === 'MENUNGGU');
                          const proof = kept.find((t) => t.proofStorageKey);
                          return (
                            <tr key={s.id} className="align-top text-ink-muted">
                              <td className="py-2.5 pr-4 font-mono font-semibold line-through decoration-ink-muted/60">{s.saleNumber}</td>
                              <td className="py-2.5 pr-4">{data.customers.find((c) => c.id === s.customerId)?.name || '—'}</td>
                              <td className="py-2.5 pr-4">
                                <span className="text-ink">{formatRupiah(kept.reduce((sum, t) => sum + t.amount, 0))}</span>
                                <span className="block text-xs">dari {formatRupiah(s.dealPrice)}</span>
                                {proof && (
                                  <button type="button" onClick={() => openTransactionProof(proof)} className="mt-0.5 text-xs font-semibold text-brand-fg underline decoration-dotted underline-offset-2 hover:decoration-solid">
                                    Lihat bukti DP
                                  </button>
                                )}
                              </td>
                              <td className="py-2.5 pr-4 font-semibold">{formatRupiah(0)}</td>
                              <td className="py-2.5 pr-4 text-xs">
                                <Badge tone="neutral">Dibatalkan</Badge>
                                <span className="mt-1 block">DP hangus (tidak dikembalikan), tetap tercatat sebagai pemasukan.</span>
                                {waiting.map((t) => (
                                  <div key={t.id} className="mt-2 space-y-1.5 rounded-lg border border-warning/30 bg-warning-soft/60 p-2">
                                    <p className="font-medium text-ink">{t.categoryName} {formatRupiah(t.amount)} menunggu verifikasi</p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {t.proofStorageKey && <Button size="sm" variant="ghost" onClick={() => openTransactionProof(t)}>Lihat bukti</Button>}
                                      <Button size="sm" disabled={verifyingTxId === t.id} onClick={() => void handleVerifyTransaction(t, 'TERVERIFIKASI')}>Verifikasi</Button>
                                      <Button size="sm" variant="danger" disabled={verifyingTxId === t.id} onClick={() => setDpReject({ transaction: t, reason: '', error: '' })}>Tolak</Button>
                                    </div>
                                  </div>
                                ))}
                              </td>
                              {can('manage_sales') && <td className="py-2.5" />}
                            </tr>
                          );
                        }
                        const balance = balanceBySale.get(s.id);
                        const issue = saleIssueText(balance?.issues ?? [], s.bookingFeePaid > s.dealPrice);
                        const saleIncome = data.financialTransactions.filter((t) => t.saleId === s.id && t.type === 'PEMASUKAN');
                        const pendingDp = saleIncome.filter((t) => t.verificationStatus === 'MENUNGGU');
                        const dpProof = saleIncome.find((t) => t.categoryId === DOWN_PAYMENT_CATEGORY.id && t.verificationStatus === 'TERVERIFIKASI' && t.proofStorageKey);
                        return (
                          <tr key={s.id} className="align-top">
                            <td className="py-2.5 pr-4 font-mono font-semibold">{s.saleNumber}</td>
                            <td className="py-2.5 pr-4">{data.customers.find((c) => c.id === s.customerId)?.name || '—'}</td>
                            <td className="py-2.5 pr-4">
                              <span className={cn(s.bookingFeePaid > s.dealPrice && 'font-semibold text-danger')}>{balance ? formatRupiah(balance.dpPaid) : '—'}</span>
                              <span className="block text-xs text-ink-muted">dari {formatRupiah(s.dealPrice)}</span>
                              {dpProof && (
                                <button type="button" onClick={() => openTransactionProof(dpProof)} className="mt-0.5 text-xs font-semibold text-brand-fg underline decoration-dotted underline-offset-2 hover:decoration-solid">
                                  Lihat bukti DP
                                </button>
                              )}
                            </td>
                            <td className="py-2.5 pr-4 font-semibold">{balance ? formatRupiah(balance.receivable) : '—'}</td>
                            <td className="py-2.5 pr-4 text-xs">
                              {balance && (
                                <Badge tone={balance.status === 'LUNAS' ? 'success' : balance.status === 'PERLU_DIPERIKSA' ? 'danger' : 'warning'}>
                                  {SALE_PAYMENT_STATUS_LABELS[balance.status]}
                                </Badge>
                              )}
                              {issue && (
                                <span className="mt-1 block font-semibold text-danger">
                                  {issue}{balance && balance.overpaid > 0 ? ` (lebih ${formatRupiah(balance.overpaid)})` : ''}
                                </span>
                              )}
                              {pendingDp.map((t) => (
                                <div key={t.id} className="mt-2 space-y-1.5 rounded-lg border border-warning/30 bg-warning-soft/60 p-2">
                                  <p className="font-medium text-ink">{t.categoryName} {formatRupiah(t.amount)} menunggu verifikasi</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {t.proofStorageKey && <Button size="sm" variant="ghost" onClick={() => openTransactionProof(t)}>Lihat bukti</Button>}
                                    <Button size="sm" disabled={verifyingTxId === t.id} onClick={() => void handleVerifyTransaction(t, 'TERVERIFIKASI')}>Verifikasi</Button>
                                    <Button size="sm" variant="danger" disabled={verifyingTxId === t.id} onClick={() => setDpReject({ transaction: t, reason: '', error: '' })}>Tolak</Button>
                                  </div>
                                </div>
                              ))}
                            </td>
                            {can('manage_sales') && (
                              <td className="py-2.5 text-right">
                                <Button
                                  size="sm"
                                  variant={issue ? 'primary' : 'secondary'}
                                  onClick={() => {
                                    setSaleCorrectionError('');
                                    setSaleCorrection({ sale: s, dealPrice: String(s.dealPrice), bookingFeePaid: String(s.bookingFeePaid), reason: '' });
                                  }}
                                >
                                  Koreksi
                                </Button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <Modal
                open={Boolean(dpReject)}
                onClose={() => { if (!verifyingTxId) setDpReject(null); }}
                title="Tolak DP"
                description={dpReject ? `${dpReject.transaction.description} · ${formatRupiah(dpReject.transaction.amount)}. DP yang ditolak tidak dihitung sebagai pemasukan dan tidak mengurangi piutang.` : undefined}
                footer={
                  <>
                    <Button variant="secondary" disabled={Boolean(verifyingTxId)} onClick={() => setDpReject(null)}>Batal</Button>
                    <Button
                      variant="danger"
                      disabled={Boolean(verifyingTxId)}
                      onClick={async () => {
                        if (!dpReject) return;
                        if (dpReject.reason.trim().length < 5) return setDpReject({ ...dpReject, error: 'Alasan penolakan minimal 5 karakter.' });
                        if (await handleVerifyTransaction(dpReject.transaction, 'DITOLAK', dpReject.reason.trim())) setDpReject(null);
                      }}
                    >
                      Tolak DP
                    </Button>
                  </>
                }
              >
                {dpReject && (
                  <Field label="Alasan penolakan" htmlFor="dp-reject-reason" required error={dpReject.error || null} hint="Minimal 5 karakter, tercatat di Audit Log.">
                    <Textarea id="dp-reject-reason" rows={3} maxLength={500} value={dpReject.reason} onChange={(e) => setDpReject({ ...dpReject, reason: e.target.value, error: '' })} />
                  </Field>
                )}
              </Modal>

              <Modal
                open={Boolean(saleCorrection)}
                onClose={() => { if (!savingSaleCorrection) setSaleCorrection(null); }}
                title={`Koreksi Penjualan ${saleCorrection?.sale.saleNumber ?? ''}`}
                description="Untuk memperbaiki salah input nominal. Transaksi booking fee di Buku Kas dan komisi yang belum dibayar ikut diselaraskan; perubahan tercatat di Audit Log."
                footer={
                  <>
                    <Button variant="secondary" disabled={savingSaleCorrection} onClick={() => setSaleCorrection(null)}>Batal</Button>
                    <Button disabled={savingSaleCorrection} onClick={handleSaveSaleCorrection}>
                      {savingSaleCorrection ? 'Menyimpan…' : 'Simpan Koreksi'}
                    </Button>
                  </>
                }
              >
                {saleCorrection && (
                  <div className="space-y-4">
                    {saleCorrectionError && <Alert tone="danger">{saleCorrectionError}</Alert>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Harga deal (Rp)" htmlFor="sc-deal" required hint={`Sebelumnya ${formatRupiah(saleCorrection.sale.dealPrice)}`}>
                        <Input id="sc-deal" type="number" min={1} inputMode="decimal" className="tabular-nums" value={saleCorrection.dealPrice} onChange={(e) => setSaleCorrection({ ...saleCorrection, dealPrice: e.target.value })} />
                      </Field>
                      <Field label="Booking fee (Rp)" htmlFor="sc-booking" required hint={`Sebelumnya ${formatRupiah(saleCorrection.sale.bookingFeePaid)}`}>
                        <Input id="sc-booking" type="number" min={0} inputMode="decimal" className="tabular-nums" value={saleCorrection.bookingFeePaid} onChange={(e) => setSaleCorrection({ ...saleCorrection, bookingFeePaid: e.target.value })} />
                      </Field>
                    </div>
                    <Field label="Alasan koreksi" htmlFor="sc-reason" required hint="Minimal 10 karakter, tercatat di Audit Log.">
                      <Textarea id="sc-reason" rows={3} placeholder="cth: Salah ketik harga deal, seharusnya Rp 1.000.000.000" value={saleCorrection.reason} onChange={(e) => setSaleCorrection({ ...saleCorrection, reason: e.target.value })} />
                    </Field>
                  </div>
                )}
              </Modal>

              <form onSubmit={handleCreateTx} className="bg-surface rounded-xl border border-line p-6 max-w-3xl space-y-4">
                <h2 className="font-display text-lg font-bold text-ink">Input Transaksi Keuangan</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Field label="Jenis" htmlFor="tx-type">
                    <Select id="tx-type" value={txForm.type} onChange={(e) => setTxForm({ ...txForm, type: e.target.value as 'PEMASUKAN' | 'PENGELUARAN', saleId: e.target.value === 'PEMASUKAN' ? txForm.saleId : '' })}>
                      <option value="PEMASUKAN">Pemasukan</option>
                      <option value="PENGELUARAN">Pengeluaran</option>
                    </Select>
                  </Field>
                  <Field label="Kategori" htmlFor="tx-category">
                    <Select id="tx-category" value={txForm.categoryId} onChange={(e) => setTxForm({ ...txForm, categoryId: e.target.value })}>
                      {data.financialCategories.filter((c) => c.type === txForm.type).map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Tanggal" htmlFor="tx-date">
                    <Input id="tx-date" type="date" value={txForm.transactionDate} onChange={(e) => setTxForm({ ...txForm, transactionDate: e.target.value })} />
                  </Field>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Nominal (Rp)" htmlFor="tx-amount" required>
                    <NumberInput id="tx-amount" step="0.01" min={1} required emptyWhenZero value={txForm.amount} onValueChange={(amount) => setTxForm({ ...txForm, amount })} className="tabular-nums" />
                  </Field>
                  <Field label="Keterangan" htmlFor="tx-description" required>
                    <Input id="tx-description" required placeholder="cth: Booking fee Blok A-03" value={txForm.description} onChange={(e) => setTxForm({ ...txForm, description: e.target.value })} />
                  </Field>
                </div>
                {txForm.type === 'PEMASUKAN' && (
                  <Field label="Untuk penjualan (opsional)" htmlFor="tx-sale" hint={payableSales.length > 0
                    ? 'Pilih bila ini pembayaran konsumen; piutang penjualan tersebut otomatis berkurang setelah tersimpan. Penjualan yang sudah lunas tidak ditampilkan.'
                    : 'Semua penjualan sudah lunas, tidak ada piutang yang perlu dihubungkan.'}>
                    <Select id="tx-sale" value={txForm.saleId} onChange={(e) => setTxForm({ ...txForm, saleId: e.target.value })}>
                      <option value="">— Tidak terkait penjualan —</option>
                      {/* Penjualan yang sudah lunas tidak ditawarkan lagi (server juga menolaknya). */}
                      {payableSales.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.saleNumber} · {data.customers.find((c) => c.id === s.customerId)?.name || 'Konsumen'}
                          {balanceBySale.has(s.id) ? ` · sisa ${formatRupiah(balanceBySale.get(s.id)!.receivable)}` : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <Button type="submit">Simpan transaksi</Button>
              </form>

              <div className="bg-surface rounded-xl border border-line p-6 relative overflow-x-auto">
                <h3 className="font-display text-base font-bold text-ink mb-4">Buku Kas Perusahaan</h3>
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-muted">
                      <th className="py-2 pr-4">Tanggal</th>
                      <th className="py-2 pr-4">Tipe</th>
                      <th className="py-2 pr-4">Kategori</th>
                      <th className="py-2 pr-4">Nominal</th>
                      <th className="py-2">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {data.financialTransactions.map((t) => (
                      <tr key={t.id}>
                        <td className="whitespace-nowrap py-2.5 pr-4">{new Date(`${t.transactionDate}T00:00:00`).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                        <td className="py-2.5 pr-4">
                          <StatusLabel label={t.type === 'PEMASUKAN' ? 'Pemasukan' : 'Pengeluaran'} tone={t.type === 'PEMASUKAN' ? 'success' : 'danger'} />
                        </td>
                        <td className="py-2.5 pr-4 text-xs">{t.categoryName}</td>
                        <td className="py-2.5 pr-4 font-semibold">{formatRupiah(t.amount)}</td>
                        <td className="py-2.5 text-xs text-ink-soft">{t.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'laporan' && (
            <div className="bg-surface rounded-xl border border-line p-6 space-y-5">
              <h2 className="font-display text-lg font-bold text-ink">Pusat Laporan & Backup Database</h2>
              <div className="flex flex-wrap gap-3">
                <a href="/api/reports/export?type=sales" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand text-white text-xs font-semibold">
                  <Download className="h-4 w-4" />
                  <span>Ekspor Laporan Penjualan (Excel CSV)</span>
                </a>
                <a href="/api/reports/export?type=finance" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-line-strong text-brand-fg text-xs font-semibold">
                  <Download className="h-4 w-4" />
                  <span>Ekspor Laporan Keuangan (Excel CSV)</span>
                </a>
                <button type="button" onClick={() => window.print()} className="px-4 py-2.5 rounded-lg border border-line-strong text-xs font-semibold text-brand-fg">
                  Cetak Ringkasan PDF
                </button>
                {!isDelegated && <AdminBackupControls />}
              </div>
            </div>
          )}

          {section === 'prospek' && <AdminLeadsPanel leads={data.leads} employees={data.employees} onReload={loadData} />}
          {section === 'berita' && <AdminNewsPanel news={data.news} onReload={loadData} />}
          {section === 'faq' && <AdminFaqPanel faqs={data.faqs} onReload={loadData} />}
          {section === 'karier' && <AdminCareerPanel vacancies={data.jobVacancies} applications={data.jobApplications} onReload={loadData} />}
          {section === 'pengaturan' && <AdminSettingsPanel settings={data.websiteSettings} onReload={loadData} />}
          {section === 'absensi' && (
            <div className="space-y-6">
              <PageHeader title="Absensi & wajah" description="Verifikasi wajah, lokasi GPS & IP kantor, persetujuan pendaftaran wajah, dan absen manual." />
              <AdminAttendancePanel />
            </div>
          )}
          {section === 'pengajuan-keuangan' && (
            <div className="space-y-6">
              <PageHeader title="Pengajuan keuangan" description="Pengajuan Anda diputuskan oleh pemegang izin keuangan lain; Anda tidak dapat menyetujui pengajuan sendiri." />
              <FinanceRequestPanel />
            </div>
          )}

          {section === 'profil-akun' && (
            <div className="space-y-5">
              <ProfilePhotoPanel />
              <AccountSettingsPanel onProfileUpdated={loadData} />
            </div>
          )}
          {section === 'hak-akses' && <AdminRolesAndAuditPanel mode="roles" roles={data.roles} employees={data.employees} auditLogs={data.auditLogs} photoUrls={Object.fromEntries(data.users.map((u) => [u.id, u.profilePhotoUrl]))} onReload={loadData} />}
          {section === 'audit-log' && <AdminRolesAndAuditPanel mode="audit" roles={data.roles} auditLogs={data.auditLogs} photoUrls={Object.fromEntries(data.users.map((u) => [u.id, u.profilePhotoUrl]))} onReload={loadData} />}
        </>
      )}
    </DashboardLayout>
  );
}
