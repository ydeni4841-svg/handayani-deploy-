import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Bell,
  CalendarDays,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSearch,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  Printer,
  Receipt,
  Search,
  Shield,
  ShieldQuestion,
  Target,
  HandCoins,
  ThumbsDown,
  ThumbsUp,
  User,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGreeting } from '../../lib/useGreeting';
import { useRealtimeRefresh } from '../../lib/realtime';
import { useApp } from '../../context/AppContext';
import { hasAnyAdminPermission } from '../../shared/permissions';
import { DashboardLayout, type SidebarNavItem } from '../../components/layout/DashboardLayout';
import { AccountSettingsPanel } from '../../components/shared/AccountSettingsPanel';
import { ChatPanel } from '../../components/shared/ChatPanel';
import { EmployeeAttendancePanel } from '../../components/shared/EmployeeAttendancePanel';
import { ProfilePhotoPanel } from '../../components/shared/ProfilePhotoPanel';
import { FinanceRequestPanel } from '../../components/shared/FinanceRequests';
import { ApplicationWorkflowPanel } from '../../components/shared/ApplicationWorkflowPanel';
import { CustomerProfile } from '../../components/shared/CustomerProfile';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/SharedUI';
import { Alert, Badge, Button, Card, DescriptionList, Field, Input, Modal, PageHeader, SectionHeader, Select, TableShell, Td, Textarea, Th, Tr, buttonClass, cn, type Tone, PhoneInput } from '../../components/ui/primitives';
import { APPLICATION_STAGE_LABELS, LEAD_STATUS_LABELS, humanizeStageCodes, formatRupiah, normalizePhone, customerHasAkad, formatSalesPeriod } from '../../shared/domain';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT } from '../../shared/passwordPolicy';
import type {
  Application,
  ApplicationStatusHistory,
  Commission,
  Customer,
  CustomerEmploymentType,
  CustomerMaritalStatus,
  DocumentRecord,
  Employee,
  HouseType,
  HouseUnit,
  Lead,
  LeadActivity,
  LeadStatus,
  NotificationItem,
  Project,
  Sale,
  Survey,
} from '../../shared/types';

interface PegawaiOverviewData {
  employee: Employee;
  metrics: {
    totalLeads: number;
    newCustomers: number;
    /** Bulan berjalan (YYYY-MM). */
    salesPeriod: string;
    /** Unit terjual bulan berjalan. */
    salesCount: number;
    monthSalesRevenue: number;
    totalSalesCount: number;
    totalSalesRevenue: number;
    /** Target unit bulan berjalan (ditetapkan Admin). */
    targetMonthlyUnits: number;
    achievementPct: number;
    verifiedCommission: number;
    pendingCommission: number;
  };
  activities: LeadActivity[];
  ownSales: Sale[];
  ownCommissions: Commission[];
  houseTypes: HouseType[];
  projects: Project[];
  houseUnits: HouseUnit[];
  customers: Customer[];
  applications: Application[];
  applicationHistories: ApplicationStatusHistory[];
  documents: DocumentRecord[];
  surveys: Survey[];
  notifications: NotificationItem[];
}

interface CustomerRowSummary {
  id: string;
  name: string;
  employeeId: string;
  employeeName: string;
  leadSource: string;
  leadStatus: LeadStatus;
  isOwnedByMe: boolean;
  phone: string;
  email: string;
  username: string;
  createdAt: string;
}

const SIDEBAR_ITEMS: SidebarNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Beranda', shortLabel: 'Beranda' },
  { id: 'notifikasi', label: 'Notifikasi', icon: Bell, group: 'Beranda' },
  { id: 'konsumen', label: 'Konsumen', icon: Users, group: 'Penjualan' },
  { id: 'prospek', label: 'Prospek', icon: Megaphone, group: 'Penjualan' },
  { id: 'prospek-tidak-tertarik', label: 'Tidak Tertarik', icon: UserX, group: 'Penjualan', parentId: 'prospek' },
  { id: 'penjualan', label: 'Penjualan Saya', icon: Receipt, group: 'Penjualan', shortLabel: 'Penjualan' },
  { id: 'target', label: 'Target', icon: Target, group: 'Penjualan' },
  { id: 'komisi', label: 'Komisi', icon: Award, group: 'Penjualan' },
  { id: 'absensi', label: 'Absensi', icon: CalendarDays, group: 'Kerja' },
  { id: 'pengajuan-keuangan', label: 'Pengajuan Keuangan', icon: HandCoins, group: 'Kerja', shortLabel: 'Pengajuan' },
  { id: 'chat', label: 'Chat Konsumen', icon: MessageSquare, group: 'Kerja', shortLabel: 'Chat' },
  { id: 'profil', label: 'Profil', icon: User, group: 'Akun' },
];

// Izin pegawai yang dibutuhkan setiap menu (salah satu cukup). Menu yang tidak tercantum selalu tersedia.
const SECTION_PERMISSIONS: Record<string, string[]> = {
  konsumen: ['view_own_customers', 'create_customer'],
  prospek: ['manage_own_leads'],
  'prospek-tidak-tertarik': ['manage_own_leads'],
  target: ['view_own_sales'],
  penjualan: ['view_own_sales'],
  komisi: ['view_own_commissions'],
  chat: ['chat_assigned_customers'],
  // Hanya pegawai yang diberi izin "Ajukan Keuangan" oleh Admin (kebijakan perusahaan).
  'pengajuan-keuangan': ['submit_finance_request'],
};
const ADMIN_MENU = 'menu-admin';
const CLOSED_STAGES = ['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'];
const LEAD_SOURCES = ['LANGSUNG', 'WEBSITE', 'WHATSAPP', 'MEDIA_SOSIAL', 'REFERENSI', 'WALK_IN', 'LAINNYA'];
const EMPTY_ACCOUNT_FORM = {
  name: '',
  employmentType: 'KARYAWAN_PNS' as CustomerEmploymentType,
  maritalStatus: 'BELUM_MENIKAH_CERAI' as CustomerMaritalStatus,
  username: '',
  email: '',
  password: '',
  phone: '',
  leadSource: 'LANGSUNG',
  customerNotes: '',
};

const formatDate = (value: string) => new Date(value).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
const formatDateTime = (value: string) => new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

function leadTone(status: LeadStatus): Tone {
  if (status === 'BERHASIL_CLOSING') return 'success';
  if (status === 'TIDAK_BERHASIL') return 'danger';
  if (status === 'LEAD_BARU') return 'accent';
  return 'info';
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="h-2 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cn('h-full rounded-full transition-[width] duration-500', pct >= 100 ? 'bg-success' : 'bg-brand')} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function PegawaiPortal() {
  const greeting = useGreeting();
  const { addToast, authUser, authPermissions } = useApp();
  const navigate = useNavigate();
  const has = (permission: string) => authUser?.role === 'ADMIN' || authPermissions.includes(permission);
  const canSection = (id: string) => !SECTION_PERMISSIONS[id] || SECTION_PERMISSIONS[id].some(has);
  const sidebarItems: SidebarNavItem[] = [
    ...SIDEBAR_ITEMS.filter((item) => canSection(item.id)),
    ...(authUser?.role === 'PEGAWAI' && hasAnyAdminPermission(authPermissions) ? [{ id: ADMIN_MENU, label: 'Menu Admin', icon: Shield, group: 'Akun' }] : []),
  ];
  const [rawSection, setSection] = useState('dashboard');
  const section = canSection(rawSection) ? rawSection : 'dashboard';

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerProgressFilter, setCustomerProgressFilter] = useState('SEMUA');
  const [customerStartDate, setCustomerStartDate] = useState('');
  const [customerEndDate, setCustomerEndDate] = useState('');
  const [customerSort, setCustomerSort] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [customerPage, setCustomerPage] = useState(1);
  const [overview, setOverview] = useState<PegawaiOverviewData | null>(null);
  const [customers, setCustomers] = useState<CustomerRowSummary[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadActivities, setLeadActivities] = useState<LeadActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState<{
    customer: Customer;
    applications: Application[];
    documents: DocumentRecord[];
    applicationHistories: ApplicationStatusHistory[];
    surveys: Survey[];
    sales: Sale[];
    username: string;
    accountActive: boolean;
    hasAccount: boolean;
    profilePhotoUrl: string | null;
  } | null>(null);
  const [customerEditing, setCustomerEditing] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountForm, setAccountForm] = useState(EMPTY_ACCOUNT_FORM);
  const [accountSaving, setAccountSaving] = useState(false);
  const [accountUsernameAvailability, setAccountUsernameAvailability] = useState<{ status: 'idle' | 'checking' | 'available' | 'taken' | 'error'; message: string }>({ status: 'idle', message: '' });

  const [leadSearch, setLeadSearch] = useState('');
  /** Prospek yang sedang ditandai "Tidak tertarik" (dialog alasan). */
  const [notInterestedLead, setNotInterestedLead] = useState<Lead | null>(null);
  const [notInterestedReason, setNotInterestedReason] = useState('');
  const [leadSaving, setLeadSaving] = useState<string | null>(null);

  /** background = muat ulang real-time: data lama tetap tampil bila gagal, tanpa pesan error. */
  const fetchAll = useCallback(async (background: boolean) => {
    if (!background) setError('');
    try {
      const [ovRes, cuRes, ldRes] = await Promise.all([
        fetch('/api/pegawai/overview', { credentials: 'include' }),
        fetch('/api/pegawai/customers', { credentials: 'include' }),
        fetch('/api/pegawai/leads', { credentials: 'include' }),
      ]);
      if (!ovRes.ok) {
        const d = await ovRes.json();
        if (!background) setError(d.error || 'Gagal memuat dashboard pegawai.');
        return;
      }
      setOverview(await ovRes.json());
      setError('');
      if (cuRes.ok) setCustomers((await cuRes.json()).customers || []);
      if (ldRes.ok) {
        const ld = await ldRes.json();
        setLeads(ld.leads || []);
        setLeadActivities(ld.activities || []);
      }
    } catch {
      if (!background) setError('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  const loadAll = useCallback(() => fetchAll(false), [fetchAll]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Real-time: berkas, status pengajuan, prospek, dan notifikasi dari pihak lain tampil tanpa refresh.
  useRealtimeRefresh(() => fetchAll(true));

  // Pemeriksaan ketersediaan username saat dialog tambah konsumen terbuka.
  useEffect(() => {
    if (!accountModalOpen) return;
    const username = accountForm.username.trim();
    if (!username) {
      setAccountUsernameAvailability({ status: 'idle', message: '' });
      return;
    }
    if (username.length < 3 || username.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      setAccountUsernameAvailability({ status: 'error', message: 'Username minimal 3 karakter; gunakan huruf, angka, titik, garis bawah, atau strip.' });
      return;
    }
    const controller = new AbortController();
    setAccountUsernameAvailability({ status: 'checking', message: '' });
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/auth/username-availability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({ username }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Gagal memeriksa username.');
        setAccountUsernameAvailability(result.available
          ? { status: 'available', message: 'Username tersedia.' }
          : { status: 'taken', message: 'Username sudah digunakan. Pilih username lain.' });
      } catch (checkError) {
        if (controller.signal.aborted) return;
        setAccountUsernameAvailability({ status: 'error', message: checkError instanceof Error ? checkError.message : 'Gagal memeriksa username.' });
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [accountForm.username, accountModalOpen]);

  const handleOpenCustomerDetail = async (id: string, options: { silent?: boolean } = {}) => {
    if (!options.silent) {
      setSection('konsumen');
      setSelectedCustomerDetail(null);
      setCustomerEditing(false);
      setDetailLoading(true);
    }
    try {
      const resp = await fetch(`/api/pegawai/customers/${id}`, { credentials: 'include' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Tidak berhak membuka detail konsumen ini.');
      if (!data.customer) throw new Error('Data detail konsumen tidak ditemukan.');
      setSelectedCustomerDetail({
        customer: data.customer,
        applications: data.applications || [],
        documents: data.documents || [],
        applicationHistories: data.applicationHistories || [],
        surveys: data.surveys || [],
        sales: data.sales || [],
        username: data.username || '',
        accountActive: Boolean(data.accountActive),
        hasAccount: Boolean(data.customer.userId),
        profilePhotoUrl: data.profilePhotoUrl || null,
      });
      window.scrollTo({ top: 0 });
    } catch (detailError) {
      addToast('error', detailError instanceof Error ? detailError.message : 'Gagal memuat detail konsumen.');
    } finally {
      setDetailLoading(false);
    }
  };

  const reloadSelectedCustomerDetail = async () => {
    const customerId = selectedCustomerDetail?.customer.id;
    await loadAll();
    if (customerId) await handleOpenCustomerDetail(customerId, { silent: true });
  };

  const handleCreateCustomerAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountUsernameAvailability.status !== 'available') {
      addToast('error', accountUsernameAvailability.message || 'Pastikan username tersedia terlebih dahulu.');
      return;
    }
    setAccountSaving(true);
    try {
      const response = await fetch('/api/pegawai/customers/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...accountForm, role: 'KONSUMEN' }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal membuat akun konsumen.');
        return;
      }
      addToast('success', `Akun konsumen ${result.user.name} berhasil dibuat.`);
      setAccountForm(EMPTY_ACCOUNT_FORM);
      setAccountUsernameAvailability({ status: 'idle', message: '' });
      setAccountModalOpen(false);
      await loadAll();
    } catch {
      addToast('error', 'Gagal terhubung ke server. Data formulir tetap tersimpan.');
    } finally {
      setAccountSaving(false);
    }
  };

  /** Simpan keputusan prospek (tertarik / tidak tertarik) sebagai aktivitas. */
  const saveLeadDecision = async (lead: Lead, status: 'TERTARIK' | 'TIDAK_BERHASIL', note: string): Promise<boolean> => {
    setLeadSaving(lead.id);
    try {
      const resp = await fetch(`/api/pegawai/leads/${lead.id}/activity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status, note }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        addToast('error', data.error || 'Gagal memperbarui prospek.');
        return false;
      }
      await loadAll();
      return true;
    } catch {
      addToast('error', 'Gagal terhubung ke server.');
      return false;
    } finally {
      setLeadSaving(null);
    }
  };

  /** Tertarik → tandai prospek, lalu buka formulir "Tambah konsumen" yang sudah terisi data prospek. */
  const handleLeadInterested = async (lead: Lead) => {
    if (!has('create_customer')) {
      addToast('error', 'Anda belum memiliki izin menambah konsumen. Hubungi Admin.');
      return;
    }
    if (lead.status !== 'TERTARIK') {
      const ok = await saveLeadDecision(lead, 'TERTARIK', lead.status === 'TIDAK_BERHASIL' ? 'Kembali tertarik — lanjut tambah konsumen.' : 'Tertarik — lanjut tambah konsumen.');
      if (!ok) return;
    }
    const usernameBase = lead.name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'konsumen';
    setAccountForm({
      ...EMPTY_ACCOUNT_FORM,
      name: lead.name,
      email: lead.email || '',
      phone: lead.phone || '',
      username: `${usernameBase}${String(Date.now()).slice(-3)}`,
      leadSource: LEAD_SOURCES.find((source) => lead.source.toUpperCase().startsWith(source)) || 'WEBSITE',
      customerNotes: lead.message ? `Dari prospek: ${lead.message}`.slice(0, 1000) : '',
    });
    setAccountModalOpen(true);
  };

  const handleSaveNotInterested = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notInterestedLead || notInterestedReason.trim().length < 5) return;
    if (await saveLeadDecision(notInterestedLead, 'TIDAK_BERHASIL', notInterestedReason.trim())) {
      addToast('success', `${notInterestedLead.name} dipindahkan ke daftar calon konsumen tidak tertarik.`);
      setNotInterestedLead(null);
      setNotInterestedReason('');
    }
  };

  // ---------------------------------------------------------------- Turunan data
  const customerProgress = useCallback((customerId: string) => {
    const applicationList = (overview?.applications || []).filter((application) => application.customerId === customerId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const activeApplication = applicationList.find((application) => !CLOSED_STAGES.includes(application.stage));
    const shown = activeApplication || applicationList[0];
    if (shown) return { value: shown.stage as string, label: APPLICATION_STAGE_LABELS[shown.stage] };
    const hasSurvey = overview?.surveys.some((survey) => survey.customerId === customerId && survey.status !== 'DIBATALKAN');
    return hasSurvey ? { value: 'SURVEI', label: 'Survei' } : { value: 'BELUM_ADA', label: 'Belum ada pengajuan' };
  }, [overview]);

  const filteredCustomers = useMemo(() => customers
    .filter((customer) => {
      const query = customerSearch.trim().toLowerCase();
      const progress = customerProgress(customer.id).value;
      return (
        (!query || [customer.name, customer.phone, customer.email, customer.username].some((value) => value.toLowerCase().includes(query)))
        && (customerProgressFilter === 'SEMUA' || progress === customerProgressFilter)
        && (!customerStartDate || customer.createdAt.slice(0, 10) >= customerStartDate)
        && (!customerEndDate || customer.createdAt.slice(0, 10) <= customerEndDate)
      );
    })
    .sort((left, right) => customerSort === 'name'
      ? left.name.localeCompare(right.name, 'id')
      : customerSort === 'oldest' ? left.createdAt.localeCompare(right.createdAt) : right.createdAt.localeCompare(left.createdAt)),
  [customers, customerSearch, customerProgressFilter, customerStartDate, customerEndDate, customerSort, customerProgress]);
  const customerPageSize = 10;
  const customerPageCount = Math.max(1, Math.ceil(filteredCustomers.length / customerPageSize));
  const currentCustomerPage = Math.min(customerPage, customerPageCount);
  const pagedCustomers = filteredCustomers.slice((currentCustomerPage - 1) * customerPageSize, currentCustomerPage * customerPageSize);

  const matchesLeadSearch = (lead: Lead) =>
    lead.name.toLowerCase().includes(leadSearch.toLowerCase()) || lead.phone.includes(leadSearch);
  const filteredLeads = leads.filter((lead) => lead.status !== 'TIDAK_BERHASIL' && matchesLeadSearch(lead));
  /** Calon konsumen tidak tertarik + alasan & tanggal dari aktivitas "tidak tertarik" terakhir. */
  const notInterestedLeads = leads
    .filter((lead) => lead.status === 'TIDAK_BERHASIL')
    .map((lead) => {
      const decision = leadActivities.find((activity) => activity.leadId === lead.id && activity.statusAfter === 'TIDAK_BERHASIL');
      return { lead, reason: decision?.note || '-', date: decision?.createdAt || lead.updatedAt };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  const filteredNotInterested = notInterestedLeads.filter((entry) => matchesLeadSearch(entry.lead));

  const customerName = (id: string) => overview?.customers.find((customer) => customer.id === id)?.name || customers.find((customer) => customer.id === id)?.name || 'Konsumen';

  /** Antrean kerja: semua hal yang menunggu tindakan Marketing PJ. */
  const workQueue = useMemo(() => {
    if (!overview) return [];
    const items: Array<{ key: string; icon: React.ComponentType<{ className?: string }>; tone: Tone; title: string; detail: string; customerId?: string; action?: () => void }> = [];
    for (const app of overview.applications) {
      if (app.stage === 'PENGAJUAN_DITERIMA' && app.submissionSource === 'KONSUMEN') {
        items.push({ key: `review-${app.id}`, icon: ClipboardCheck, tone: 'accent', title: `Tinjau pengajuan ${app.applicationNumber}`, detail: customerName(app.customerId), customerId: app.customerId });
      }
      if (app.stage === 'MENUNGGU_SLIK_OJK') {
        items.push({ key: `slik-${app.id}`, icon: ShieldQuestion, tone: 'warning', title: `Input hasil SLIK OJK`, detail: `${customerName(app.customerId)} · ${app.applicationNumber}`, customerId: app.customerId });
      }
    }
    const pendingDocs = overview.documents.filter((document) => document.status === 'MENUNGGU_VERIFIKASI');
    const docsByCustomer = new Map<string, number>();
    for (const document of pendingDocs) docsByCustomer.set(document.customerId, (docsByCustomer.get(document.customerId) || 0) + 1);
    for (const [customerId, count] of docsByCustomer) {
      items.push({ key: `docs-${customerId}`, icon: FileSearch, tone: 'warning', title: `Verifikasi ${count} dokumen`, detail: customerName(customerId), customerId });
    }
    for (const survey of overview.surveys.filter((entry) => entry.status === 'MENUNGGU_PEGAWAI')) {
      items.push({ key: `survey-${survey.id}`, icon: CalendarClock, tone: 'info', title: 'Konfirmasi jadwal survei', detail: `${customerName(survey.customerId)} · ${formatDateTime(survey.scheduledAt)}`, customerId: survey.customerId });
    }
    const newLeads = leads.filter((lead) => lead.status === 'LEAD_BARU');
    if (newLeads.length > 0) {
      items.push({ key: 'leads', icon: Megaphone, tone: 'accent', title: `Hubungi ${newLeads.length} prospek baru`, detail: newLeads.slice(0, 2).map((lead) => lead.name).join(', '), action: () => setSection('prospek') });
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, leads, customers]);

  const accountFormInvalid = accountUsernameAvailability.status === 'taken' || accountUsernameAvailability.status === 'error';

  return (
    <DashboardLayout
      portalTitle="Portal Pegawai"
      items={sidebarItems}
      activeSection={section}
      onSelectSection={(next) => {
        if (next === ADMIN_MENU) return navigate('/admin');
        setSelectedCustomerDetail(null);
        setCustomerEditing(false);
        setSection(next);
      }}
      notifications={overview?.notifications || []}
      onReloadNotifications={loadAll}
      notificationSection="notifikasi"
      mobilePrimaryIds={['dashboard', 'konsumen', 'prospek', 'absensi']}
    >
      {loading && <LoadingSkeleton rows={5} />}
      {!loading && error && <ErrorBanner message={error} onRetry={loadAll} />}

      {!loading && !error && overview && (
        <>
          {/* ============================================================ Dashboard */}
          {section === 'dashboard' && (
            <div className="space-y-6">
              {authUser?.pendingEmail && (
                <Alert tone="warning" title="Email login baru menunggu konfirmasi" action={<Button size="sm" variant="secondary" onClick={() => setSection('profil')}>Konfirmasi di Profil</Button>}>
                  Masukkan kode yang dikirim ke {authUser.pendingEmail}. Sampai dikonfirmasi, gunakan email {authUser.email} untuk masuk.
                </Alert>
              )}
              <PageHeader
                title={`${greeting}, ${(authUser?.nickname || overview.employee.name).split(' ')[0]}`}
                description={`${overview.employee.position} · ${workQueue.length > 0 ? `${workQueue.length} hal menunggu tindakan Anda` : 'Tidak ada pekerjaan yang tertunda'}`}
                actions={has('create_customer') && <Button icon={UserPlus} onClick={() => setAccountModalOpen(true)}>Tambah konsumen</Button>}
              />

              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card lg:grid-cols-4">
                {[
                  { label: 'Konsumen dikelola', value: overview.metrics.newCustomers },
                  { label: 'Prospek', value: overview.metrics.totalLeads },
                  { label: 'Unit terjual bulan ini', value: `${overview.metrics.salesCount}/${overview.metrics.targetMonthlyUnits}` },
                  { label: 'Komisi diterima', value: formatRupiah(overview.metrics.verifiedCommission) },
                ].map((metric) => (
                  <div key={metric.label} className="bg-surface px-5 py-4">
                    <p className="text-xs text-ink-muted">{metric.label}</p>
                    <p className="mt-1 truncate font-display text-xl font-bold tabular-nums text-ink">{metric.value}</p>
                  </div>
                ))}
              </div>

              <div className="grid gap-6 lg:grid-cols-3">
                <Card className="lg:col-span-2" padded={false}>
                  <div className="p-5 pb-3 sm:p-6 sm:pb-3">
                    <SectionHeader title="Perlu tindakan" description="Diurutkan berdasarkan alur kerja: review, SLIK, dokumen, survei, prospek." />
                  </div>
                  {workQueue.length === 0 ? (
                    <div className="px-6 pb-6">
                      <EmptyState icon={CheckCircle2} title="Semua beres" description="Tidak ada pengajuan, dokumen, atau survei yang menunggu Anda." compact />
                    </div>
                  ) : (
                    <ul className="divide-y divide-line border-t border-line">
                      {workQueue.map((item) => {
                        const Icon = item.icon;
                        return (
                          <li key={item.key}>
                            <button
                              type="button"
                              onClick={() => (item.customerId ? void handleOpenCustomerDetail(item.customerId) : item.action?.())}
                              className="group flex w-full items-center gap-4 px-5 py-3.5 text-left transition-colors hover:bg-canvas/70 sm:px-6"
                            >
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

                <Card>
                  <SectionHeader title={`Target ${formatSalesPeriod(overview.metrics.salesPeriod)}`} actions={has('view_own_sales') && <Button variant="ghost" size="sm" onClick={() => setSection('target')}>Detail</Button>} />
                  <div className="mt-5 space-y-5">
                    <div>
                      <div className="mb-2 flex items-baseline justify-between text-sm">
                        <span className="text-ink-soft">Unit</span>
                        <span className="font-semibold tabular-nums text-ink">{overview.metrics.salesCount} / {overview.metrics.targetMonthlyUnits}</span>
                      </div>
                      <ProgressBar value={overview.metrics.targetMonthlyUnits ? (overview.metrics.salesCount / overview.metrics.targetMonthlyUnits) * 100 : 0} label="Capaian unit" />
                    </div>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="text-ink-soft">Nilai penjualan bulan ini</span>
                      <span className="font-semibold tabular-nums text-ink">{formatRupiah(overview.metrics.monthSalesRevenue)}</span>
                    </div>
                  </div>
                  {overview.activities.length > 0 && (
                    <div className="mt-6 border-t border-line pt-5">
                      <p className="text-sm font-medium text-ink">Aktivitas prospek terbaru</p>
                      <ul className="mt-3 space-y-3">
                        {overview.activities.slice(0, 4).map((activity) => (
                          <li key={activity.id} className="text-sm">
                            <Badge tone={leadTone(activity.statusAfter)} icon={false}>{LEAD_STATUS_LABELS[activity.statusAfter] || activity.statusAfter}</Badge>
                            <p className="mt-1 line-clamp-2 text-ink-soft">{activity.note}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}

          {/* ============================================================ Notifikasi */}
          {section === 'notifikasi' && (
            <div className="space-y-6">
              <PageHeader title="Notifikasi" />
              {overview.notifications.length === 0 ? (
                <EmptyState icon={Bell} title="Belum ada notifikasi" description="Pembaruan pengajuan, dokumen, dan chat akan tampil di sini." />
              ) : (
                <Card padded={false}>
                  <ul className="divide-y divide-line">
                    {overview.notifications.map((notification) => (
                      <li key={notification.id} className={cn('flex gap-3 px-5 py-4', !notification.isRead && 'bg-brand-soft/40')}>
                        <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', notification.isRead ? 'bg-line-strong' : 'bg-brand')} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-ink">{notification.title}</p>
                            <span className="text-xs tabular-nums text-ink-muted">{formatDateTime(notification.createdAt)}</span>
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

          {/* ============================================================ Detail konsumen */}
          {section === 'konsumen' && (detailLoading || selectedCustomerDetail) && (
            <div className="space-y-6">
              {detailLoading && !selectedCustomerDetail && <LoadingSkeleton rows={4} />}
              {selectedCustomerDetail && (
                <>
                  <CustomerProfile
                    customer={selectedCustomerDetail.customer}
                    username={selectedCustomerDetail.username}
                    accountActive={selectedCustomerDetail.accountActive}
                    hasAccount={selectedCustomerDetail.hasAccount}
                    photoUrl={selectedCustomerDetail.profilePhotoUrl}
                    employees={[overview.employee]}
                    mode="marketing"
                    editing={customerEditing}
                    onEditingChange={setCustomerEditing}
                    onBack={() => { setCustomerEditing(false); setSelectedCustomerDetail(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                    onReload={reloadSelectedCustomerDetail}
                    onNotify={addToast}
                  />
                  {!customerEditing && (
                    <>
                      <ApplicationWorkflowPanel
                        mode="marketing"
                        applications={selectedCustomerDetail.applications}
                        customers={[selectedCustomerDetail.customer]}
                        documents={selectedCustomerDetail.documents}
                        surveys={selectedCustomerDetail.surveys}
                        notifications={overview.notifications}
                        projects={overview.projects}
                        houseTypes={overview.houseTypes}
                        houseUnits={overview.houseUnits}
                        employees={[overview.employee]}
                        customerFilterId={selectedCustomerDetail.customer.id}
                        allowCreateApplication={!selectedCustomerDetail.applications.some((application) => !CLOSED_STAGES.includes(application.stage))
                          && !customerHasAkad(selectedCustomerDetail.applications, selectedCustomerDetail.customer.id)}
                        onReload={reloadSelectedCustomerDetail}
                        onNotify={addToast}
                      />
                      <div className="grid gap-6 lg:grid-cols-2">
                        <Card>
                          <SectionHeader title="Riwayat pengajuan" />
                          {selectedCustomerDetail.applications.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Belum ada riwayat pengajuan.</p> : (
                            <ul className="mt-4 space-y-5">
                              {[...selectedCustomerDetail.applications].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((application) => {
                                const houseType = overview.houseTypes.find((house) => house.id === application.houseTypeId);
                                const unit = overview.houseUnits.find((entry) => entry.id === application.houseUnitId);
                                return (
                                  <li key={application.id}>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="text-sm font-semibold text-ink">{application.applicationNumber} · {houseType?.name || 'Rumah'}{unit ? ` · ${unit.blockCode}` : ''}</p>
                                      <Badge tone={CLOSED_STAGES.includes(application.stage) && application.stage !== 'SERAH_TERIMA' ? 'danger' : 'info'}>{APPLICATION_STAGE_LABELS[application.stage]}</Badge>
                                    </div>
                                    {(application.cancellationReason || application.reviewNote) && <p className="mt-1 text-xs text-danger">Alasan: {application.cancellationReason || application.reviewNote}</p>}
                                    <ol className="mt-3 space-y-2 border-l border-line pl-4">
                                      {selectedCustomerDetail.applicationHistories.filter((history) => history.applicationId === application.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((history) => (
                                        <li key={history.id} className="text-xs">
                                          <p className="font-medium text-ink">{APPLICATION_STAGE_LABELS[history.stage]} <span className="font-normal text-ink-muted">· {formatDateTime(history.createdAt)}</span></p>
                                          <p className="text-ink-soft">{humanizeStageCodes(history.note)} · {history.changedByName}</p>
                                        </li>
                                      ))}
                                    </ol>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </Card>
                        <Card>
                          <SectionHeader title="Riwayat penjualan" />
                          {selectedCustomerDetail.sales.length === 0 ? <p className="mt-3 text-sm text-ink-muted">Belum ada transaksi penjualan.</p> : (
                            <ul className="mt-3 divide-y divide-line">
                              {selectedCustomerDetail.sales.map((sale) => (
                                <li key={sale.id} className="py-3 text-sm">
                                  <p className="font-semibold text-ink">{sale.saleNumber} · <span className="tabular-nums">{formatRupiah(sale.dealPrice)}</span></p>
                                  <p className="mt-1 text-xs text-ink-muted">{formatDate(sale.saleDate)} · {sale.paymentMethod.replace(/_/g, ' ')} · {sale.status.replace(/_/g, ' ')}</p>
                                </li>
                              ))}
                            </ul>
                          )}
                        </Card>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {/* ============================================================ Daftar konsumen */}
          {section === 'konsumen' && !detailLoading && !selectedCustomerDetail && (
            <div className="space-y-6">
              <PageHeader
                title="Konsumen"
                description={`${filteredCustomers.length} konsumen yang menjadi tanggung jawab Anda.`}
                actions={has('create_customer') && <Button icon={UserPlus} onClick={() => setAccountModalOpen(true)}>Tambah konsumen</Button>}
              />
              {has('view_own_customers') ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="relative sm:col-span-2">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                      <Input type="search" aria-label="Cari nama, nomor HP, username, email" placeholder="Cari nama, HP, username, email" value={customerSearch} onChange={(event) => { setCustomerSearch(event.target.value); setCustomerPage(1); }} className="pl-9" />
                    </div>
                    <Select aria-label="Filter progres konsumen" value={customerProgressFilter} onChange={(event) => { setCustomerProgressFilter(event.target.value); setCustomerPage(1); }}>
                      <option value="SEMUA">Semua progres</option>
                      <option value="BELUM_ADA">Belum ada pengajuan</option>
                      <option value="SURVEI">Survei</option>
                      {Object.entries(APPLICATION_STAGE_LABELS).map(([stage, label]) => <option key={stage} value={stage}>{label}</option>)}
                    </Select>
                    <Select aria-label="Urutkan konsumen" value={customerSort} onChange={(event) => setCustomerSort(event.target.value as typeof customerSort)}>
                      <option value="newest">Terbaru</option>
                      <option value="oldest">Terlama</option>
                      <option value="name">Nama A–Z</option>
                    </Select>
                    <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-4 lg:max-w-md">
                      <Field label="Terdaftar dari" htmlFor="customer-start-date">
                        <Input id="customer-start-date" type="date" value={customerStartDate} onChange={(event) => { setCustomerStartDate(event.target.value); setCustomerPage(1); }} />
                      </Field>
                      <Field label="Sampai" htmlFor="customer-end-date">
                        <Input id="customer-end-date" type="date" value={customerEndDate} onChange={(event) => { setCustomerEndDate(event.target.value); setCustomerPage(1); }} />
                      </Field>
                    </div>
                  </div>

                  {pagedCustomers.length === 0 ? (
                    <EmptyState icon={Users} title={customers.length === 0 ? 'Belum ada konsumen' : 'Tidak ada yang cocok'} description={customers.length === 0 ? 'Konsumen yang ditugaskan atau Anda daftarkan akan tampil di sini.' : 'Ubah kata kunci atau filter pencarian.'} />
                  ) : (
                    <>
                      {/* Desktop: tabel */}
                      <div className="hidden md:block">
                        <TableShell>
                          <thead>
                            <tr>
                              <Th>Konsumen</Th>
                              <Th>Kontak</Th>
                              <Th>Sumber</Th>
                              <Th>Progres</Th>
                              <Th>Terdaftar</Th>
                              <Th><span className="sr-only">Aksi</span></Th>
                            </tr>
                          </thead>
                          <tbody>
                            {pagedCustomers.map((customer) => {
                              const progress = customerProgress(customer.id);
                              return (
                                <Tr key={customer.id} onClick={() => void handleOpenCustomerDetail(customer.id)}>
                                  <Td><span className="font-medium text-ink">{customer.name}</span>{customer.username && <span className="block text-xs text-ink-muted">@{customer.username}</span>}</Td>
                                  <Td><span className="tabular-nums">{customer.phone}</span><span className="block max-w-[14rem] truncate text-xs text-ink-muted">{customer.email}</span></Td>
                                  <Td className="text-xs">{(customer.leadSource || '-').replace(/_/g, ' ')}</Td>
                                  <Td><Badge tone={['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'DIBATALKAN'].includes(progress.value) ? 'danger' : progress.value === 'BELUM_ADA' ? 'neutral' : 'info'}>{progress.label}</Badge></Td>
                                  <Td className="whitespace-nowrap text-xs tabular-nums">{formatDate(customer.createdAt)}</Td>
                                  <Td align="right"><span className="text-xs font-semibold text-brand-fg">Buka</span></Td>
                                </Tr>
                              );
                            })}
                          </tbody>
                        </TableShell>
                      </div>
                      {/* Ponsel: kartu */}
                      <ul className="space-y-3 md:hidden">
                        {pagedCustomers.map((customer) => {
                          const progress = customerProgress(customer.id);
                          return (
                            <li key={customer.id}>
                              <button type="button" onClick={() => void handleOpenCustomerDetail(customer.id)} className="w-full rounded-xl border border-line bg-surface p-4 text-left shadow-card">
                                <div className="flex items-start justify-between gap-3">
                                  <span className="font-medium text-ink">{customer.name}</span>
                                  <span className="text-xs tabular-nums text-ink-muted">{formatDate(customer.createdAt)}</span>
                                </div>
                                <p className="mt-1 text-sm tabular-nums text-ink-soft">{customer.phone}</p>
                                <div className="mt-3"><Badge tone={progress.value === 'BELUM_ADA' ? 'neutral' : 'info'}>{progress.label}</Badge></div>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}

                  {filteredCustomers.length > customerPageSize && (
                    <nav className="flex items-center justify-between gap-3 text-sm" aria-label="Halaman daftar konsumen">
                      <p className="text-ink-muted">Halaman {currentCustomerPage} dari {customerPageCount}</p>
                      <div className="flex gap-2">
                        <Button variant="secondary" size="sm" disabled={currentCustomerPage <= 1} onClick={() => setCustomerPage(currentCustomerPage - 1)}>Sebelumnya</Button>
                        <Button variant="secondary" size="sm" disabled={currentCustomerPage >= customerPageCount} onClick={() => setCustomerPage(currentCustomerPage + 1)}>Berikutnya</Button>
                      </div>
                    </nav>
                  )}
                </>
              ) : (
                <EmptyState icon={Shield} title="Akses daftar konsumen belum diberikan" description="Anda tetap dapat menambahkan konsumen baru. Hubungi Admin untuk izin melihat daftar konsumen." />
              )}
            </div>
          )}

          {/* ============================================================ Prospek */}
          {section === 'prospek' && (
            <div className="space-y-6">
              <PageHeader
                title="Prospek"
                description="Prospek dari website yang ditugaskan Admin kepada Anda. Pilih Tertarik untuk langsung menambahkannya sebagai konsumen; prospek yang sudah punya akun otomatis hilang dari daftar."
                actions={<Button variant="secondary" icon={UserX} onClick={() => setSection('prospek-tidak-tertarik')}>Tidak tertarik ({notInterestedLeads.length})</Button>}
              />
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                <Input type="search" aria-label="Cari prospek" placeholder="Cari nama atau nomor HP" value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} className="pl-9" />
              </div>
              {filteredLeads.length === 0 ? (
                <EmptyState icon={Megaphone} title="Tidak ada prospek" description="Prospek dari website akan muncul di sini setelah Admin menugaskannya kepada Anda." />
              ) : (
                <Card padded={false}>
                  <ul className="divide-y divide-line">
                    {filteredLeads.map((lead) => {
                      const lastActivity = leadActivities.find((activity) => activity.leadId === lead.id);
                      return (
                        <li key={lead.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-ink">{lead.name}</span>
                              <Badge tone={leadTone(lead.status)}>{LEAD_STATUS_LABELS[lead.status]}</Badge>
                            </div>
                            <p className="mt-1 text-sm text-ink-muted"><span className="tabular-nums">{lead.phone}</span> · {lead.source.replace(/_/g, ' ')} · {formatDate(lead.createdAt)}</p>
                            {lastActivity && <p className="mt-1 line-clamp-1 text-xs text-ink-soft">Terakhir: {lastActivity.note}</p>}
                          </div>
                          <div className="flex shrink-0 flex-wrap gap-2">
                            <a href={`https://wa.me/${normalizePhone(lead.phone)}`} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'sm')}>
                              <MessageSquare className="h-4 w-4" aria-hidden="true" /> WhatsApp
                            </a>
                            <Button size="sm" variant="secondary" icon={ThumbsDown} disabled={leadSaving === lead.id} onClick={() => { setNotInterestedLead(lead); setNotInterestedReason(''); }}>Tidak tertarik</Button>
                            <Button size="sm" icon={ThumbsUp} loading={leadSaving === lead.id} onClick={() => void handleLeadInterested(lead)}>Tertarik</Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              )}
              {leadActivities.length > 0 && (
                <Card>
                  <SectionHeader title="Riwayat follow-up" />
                  <ul className="mt-4 space-y-3">
                    {leadActivities.slice(0, 8).map((activity) => (
                      <li key={activity.id} className="text-sm">
                        <span className="font-medium text-ink">{activity.employeeName}</span>
                        <span className="text-ink-muted"> · {LEAD_STATUS_LABELS[activity.statusAfter]} · {formatDateTime(activity.createdAt)}</span>
                        <p className="text-ink-soft">{activity.note}</p>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}

          {/* ============================================================ Prospek → Tidak tertarik */}
          {section === 'prospek-tidak-tertarik' && (
            <div className="space-y-6">
              <PageHeader
                title="Calon konsumen tidak tertarik"
                description="Prospek yang Anda tandai tidak tertarik beserta alasannya. Pilih Tertarik bila calon konsumen berubah pikiran."
                breadcrumbs={[{ label: 'Prospek', onClick: () => setSection('prospek') }, { label: 'Tidak tertarik' }]}
              />
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                <Input type="search" aria-label="Cari calon konsumen tidak tertarik" placeholder="Cari nama atau nomor HP" value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} className="pl-9" />
              </div>
              {filteredNotInterested.length === 0 ? (
                <EmptyState icon={UserX} title={notInterestedLeads.length === 0 ? 'Belum ada calon konsumen tidak tertarik' : 'Tidak ada yang cocok'} description={notInterestedLeads.length === 0 ? 'Prospek yang ditandai Tidak tertarik akan muncul di sini.' : 'Ubah kata kunci pencarian.'} />
              ) : (
                <TableShell>
                  <thead>
                    <tr>
                      <Th>Nama konsumen</Th>
                      <Th>Tanggal</Th>
                      <Th>Alasan</Th>
                      <Th>WhatsApp</Th>
                      <Th><span className="sr-only">Aksi</span></Th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredNotInterested.map(({ lead, reason, date }) => (
                      <tr key={lead.id} className="border-t border-line align-top">
                        <Td><span className="font-medium text-ink">{lead.name}</span>{lead.email && <span className="block text-xs text-ink-muted">{lead.email}</span>}</Td>
                        <Td className="whitespace-nowrap text-xs tabular-nums">{formatDate(date)}</Td>
                        <Td className="min-w-[12rem] max-w-md text-sm text-ink-soft">{reason}</Td>
                        <Td>
                          <a href={`https://wa.me/${normalizePhone(lead.phone)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium text-brand-fg hover:underline">
                            <MessageSquare className="h-4 w-4" aria-hidden="true" /><span className="tabular-nums">{lead.phone}</span>
                          </a>
                        </Td>
                        <Td align="right">
                          <Button size="sm" icon={ThumbsUp} loading={leadSaving === lead.id} onClick={() => void handleLeadInterested(lead)}>Tertarik</Button>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
            </div>
          )}

          {/* ============================================================ Penjualan */}
          {section === 'penjualan' && (
            <div className="space-y-6">
              <PageHeader
                title="Penjualan saya"
                actions={
                  <div className="flex gap-2 no-print">
                    <a href="/api/reports/export?type=sales" className={buttonClass('secondary', 'md')}><Download className="h-4 w-4" aria-hidden="true" /> Ekspor CSV</a>
                    <Button variant="secondary" icon={Printer} onClick={() => window.print()}>Cetak</Button>
                  </div>
                }
              />
              {overview.ownSales.length === 0 ? (
                <EmptyState icon={Receipt} title="Belum ada penjualan" description="Penjualan yang diverifikasi Admin akan tampil di sini." />
              ) : (
                <TableShell>
                  <thead><tr><Th>No. transaksi</Th><Th>Tanggal</Th><Th align="right">Harga deal</Th><Th>Metode</Th><Th>Status</Th></tr></thead>
                  <tbody>
                    {overview.ownSales.map((sale) => (
                      <Tr key={sale.id}>
                        <Td className="font-mono text-xs font-semibold text-ink">{sale.saleNumber}</Td>
                        <Td className="tabular-nums">{formatDate(sale.saleDate)}</Td>
                        <Td align="right" className="font-semibold tabular-nums text-ink">{formatRupiah(sale.dealPrice)}</Td>
                        <Td>{sale.paymentMethod.replace(/_/g, ' ')}</Td>
                        <Td><Badge tone={sale.status === 'DIBATALKAN' ? 'danger' : 'info'}>{sale.status.replace(/_/g, ' ').toLowerCase()}</Badge></Td>
                      </Tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
            </div>
          )}

          {/* ============================================================ Target */}
          {section === 'target' && (
            <div className="space-y-6">
              <PageHeader title="Target penjualan" description={`Target unit ${formatSalesPeriod(overview.metrics.salesPeriod)} yang ditetapkan Admin. Penjualan dihitung pada bulan tanggal penjualannya.`} />
              <div className="grid gap-6 md:grid-cols-2">
                <Card>
                  <p className="text-sm text-ink-muted">Unit terjual · {formatSalesPeriod(overview.metrics.salesPeriod)}</p>
                  <p className="mt-1 font-display text-3xl font-bold tabular-nums text-ink">{overview.metrics.salesCount}<span className="text-lg text-ink-muted"> / {overview.metrics.targetMonthlyUnits} unit</span></p>
                  <div className="mt-4"><ProgressBar value={overview.metrics.targetMonthlyUnits ? (overview.metrics.salesCount / overview.metrics.targetMonthlyUnits) * 100 : 0} label="Capaian unit" /></div>
                  <p className="mt-3 text-sm tabular-nums text-ink-soft">
                    {overview.metrics.targetMonthlyUnits > 0 ? `Capaian ${overview.metrics.achievementPct}%` : 'Target bulan ini belum ditetapkan Admin.'}
                  </p>
                </Card>
                <Card>
                  <p className="text-sm text-ink-muted">Nilai penjualan bulan ini</p>
                  <p className="mt-1 font-display text-3xl font-bold tabular-nums text-ink">{formatRupiah(overview.metrics.monthSalesRevenue)}</p>
                  <p className="mt-3 text-sm tabular-nums text-ink-soft">Sepanjang waktu: {overview.metrics.totalSalesCount} unit · {formatRupiah(overview.metrics.totalSalesRevenue)}</p>
                </Card>
              </div>
            </div>
          )}

          {/* ============================================================ Komisi */}
          {section === 'komisi' && (
            <div className="space-y-6">
              <PageHeader title="Komisi" description="Komisi dihitung dari transaksi yang diverifikasi Admin." />
              <div className="grid gap-4 sm:grid-cols-2">
                <Card><p className="text-sm text-ink-muted">Diterima / disetujui</p><p className="mt-1 font-display text-2xl font-bold tabular-nums text-success">{formatRupiah(overview.metrics.verifiedCommission)}</p></Card>
                <Card><p className="text-sm text-ink-muted">Menunggu verifikasi</p><p className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{formatRupiah(overview.metrics.pendingCommission)}</p></Card>
              </div>
              {overview.ownCommissions.length === 0 ? (
                <EmptyState icon={Award} title="Belum ada komisi" description="Komisi tercatat setelah penjualan diverifikasi Admin." />
              ) : (
                <TableShell>
                  <thead><tr><Th>Keterangan</Th><Th>Skema</Th><Th align="right">Nominal</Th><Th>Status</Th></tr></thead>
                  <tbody>
                    {overview.ownCommissions.map((commission) => (
                      <Tr key={commission.id}>
                        <Td className="text-ink">{commission.notes}</Td>
                        <Td>{commission.ruleType === 'PERSENTASE' ? `${commission.ruleValue}%` : 'Nominal tetap'}</Td>
                        <Td align="right" className="font-semibold tabular-nums text-ink">{formatRupiah(commission.amount)}</Td>
                        <Td><Badge tone={commission.status === 'DIBAYARKAN' || commission.status === 'DISETUJUI' ? 'success' : commission.status === 'DIBATALKAN' ? 'danger' : 'warning'}>{commission.status.replace(/_/g, ' ').toLowerCase()}</Badge></Td>
                      </Tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
            </div>
          )}

          {section === 'chat' && (
            <div className="space-y-6">
              <PageHeader title="Chat konsumen" description="Percakapan dengan konsumen binaan Anda." />
              <ChatPanel rolePerspective="PEGAWAI" />
            </div>
          )}
          {section === 'absensi' && (
            <div className="space-y-6">
              <PageHeader title="Absensi" />
              <EmployeeAttendancePanel />
            </div>
          )}

          {/* ============================================================ Profil */}
          {section === 'pengajuan-keuangan' && (
            <div className="space-y-6">
              <PageHeader title="Pengajuan keuangan" description="Ajukan permohonan dana (Cash) atau pembelian secara kredit kepada bagian keuangan." />
              <FinanceRequestPanel />
            </div>
          )}

          {section === 'profil' && (
            <div className="space-y-6">
              <PageHeader title="Profil" />
              <Card>
                <SectionHeader title="Data pegawai" description="Diatur oleh Admin." />
                <div className="mt-5">
                  <DescriptionList
                    columns={3}
                    items={[
                      { label: 'Nama', value: overview.employee.name },
                      { label: 'Jabatan', value: overview.employee.position },
                      { label: 'Email', value: overview.employee.email },
                      { label: 'Telepon', value: overview.employee.phone },
                      { label: 'Rate komisi dasar', value: `${overview.employee.commissionRatePercent}%` },
                    ]}
                  />
                </div>
              </Card>
              <ProfilePhotoPanel />
              <AccountSettingsPanel onProfileUpdated={loadAll} />
            </div>
          )}
        </>
      )}

      {/* ============================================================ Dialog: tambah konsumen */}
      <Modal
        open={accountModalOpen}
        onClose={() => !accountSaving && setAccountModalOpen(false)}
        size="lg"
        title="Tambah konsumen & akun login"
        description={overview ? `Marketing PJ otomatis ditetapkan kepada Anda (${overview.employee.name}).` : undefined}
        footer={
          <>
            <Button variant="secondary" disabled={accountSaving} onClick={() => setAccountModalOpen(false)}>Batal</Button>
            <Button type="submit" form="pegawai-customer-account-form" loading={accountSaving} disabled={accountUsernameAvailability.status !== 'available'}>Buat akun konsumen</Button>
          </>
        }
      >
        <form id="pegawai-customer-account-form" onSubmit={handleCreateCustomerAccount} className="space-y-4">
          <Field label="Nama lengkap" htmlFor="pc-name" required>
            <Input id="pc-name" required minLength={2} value={accountForm.name} onChange={(event) => setAccountForm({ ...accountForm, name: event.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pekerjaan" htmlFor="pc-employment" required>
              <Select id="pc-employment" required value={accountForm.employmentType} onChange={(event) => setAccountForm({ ...accountForm, employmentType: event.target.value as CustomerEmploymentType })}>
                <option value="KARYAWAN_PNS">Karyawan / PNS</option>
                <option value="WIRASWASTA">Wiraswasta</option>
              </Select>
            </Field>
            <Field label="Status pernikahan" htmlFor="pc-marital" required>
              <Select id="pc-marital" required value={accountForm.maritalStatus} onChange={(event) => setAccountForm({ ...accountForm, maritalStatus: event.target.value as CustomerMaritalStatus })}>
                <option value="MENIKAH">Menikah</option>
                <option value="BELUM_MENIKAH_CERAI">Belum menikah / cerai</option>
              </Select>
            </Field>
            <Field label="Username" htmlFor="pc-username" required error={accountFormInvalid ? accountUsernameAvailability.message : null} hint={!accountFormInvalid ? (accountUsernameAvailability.status === 'checking' ? 'Memeriksa…' : accountUsernameAvailability.message || 'Huruf, angka, titik, garis bawah, strip.') : undefined}>
              <Input id="pc-username" required minLength={3} maxLength={60} pattern="[a-zA-Z0-9._\-]+" value={accountForm.username} invalid={accountFormInvalid} onChange={(event) => setAccountForm({ ...accountForm, username: event.target.value })} />
            </Field>
            <Field label="Password awal" htmlFor="pc-password" required hint={PASSWORD_POLICY_HINT}>
              <Input id="pc-password" type="password" required minLength={PASSWORD_MIN_LENGTH} maxLength={128} autoComplete="new-password" value={accountForm.password} onChange={(event) => setAccountForm({ ...accountForm, password: event.target.value })} />
            </Field>
            <Field label="Email" htmlFor="pc-email" required>
              <Input id="pc-email" type="email" required value={accountForm.email} onChange={(event) => setAccountForm({ ...accountForm, email: event.target.value })} />
            </Field>
            <Field label="Nomor HP / WhatsApp" htmlFor="pc-phone" required hint="Diawali 62 (awalan 0 otomatis menjadi 62), 12–14 angka.">
              <PhoneInput id="pc-phone" required value={accountForm.phone} onValueChange={(value) => setAccountForm({ ...accountForm, phone: value })} />
            </Field>
          </div>
          <Field label="Sumber informasi" htmlFor="pc-source">
            <Select id="pc-source" value={accountForm.leadSource} onChange={(event) => setAccountForm({ ...accountForm, leadSource: event.target.value })}>
              {LEAD_SOURCES.map((source) => <option key={source} value={source}>{source.replace(/_/g, ' ').toLowerCase()}</option>)}
            </Select>
          </Field>
          <Field label="Keterangan" htmlFor="pc-notes">
            <Textarea id="pc-notes" rows={2} value={accountForm.customerNotes} onChange={(event) => setAccountForm({ ...accountForm, customerNotes: event.target.value })} />
          </Field>
        </form>
      </Modal>

      {/* ============================================================ Dialog: prospek tidak tertarik */}
      <Modal
        open={Boolean(notInterestedLead)}
        onClose={() => !leadSaving && setNotInterestedLead(null)}
        title="Tandai tidak tertarik"
        description={notInterestedLead ? `${notInterestedLead.name} · ${notInterestedLead.phone}. Prospek dipindahkan ke daftar calon konsumen tidak tertarik.` : undefined}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(leadSaving)} onClick={() => setNotInterestedLead(null)}>Batal</Button>
            <Button type="submit" form="lead-not-interested-form" variant="danger" loading={Boolean(leadSaving)} disabled={notInterestedReason.trim().length < 5}>Simpan</Button>
          </>
        }
      >
        <form id="lead-not-interested-form" onSubmit={handleSaveNotInterested}>
          <Field label="Alasan" htmlFor="ni-reason" required hint="Minimal 5 karakter. Mis. harga belum cocok, lokasi terlalu jauh.">
            <Textarea id="ni-reason" required minLength={5} maxLength={500} rows={3} value={notInterestedReason} onChange={(e) => setNotInterestedReason(e.target.value)} />
          </Field>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
