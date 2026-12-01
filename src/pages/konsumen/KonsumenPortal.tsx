import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileUp,
  Home,
  LayoutDashboard,
  Mail,
  MessageSquare,
  Phone,
  User,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DashboardLayout, type SidebarNavItem } from '../../components/layout/DashboardLayout';
import { AccountSettingsPanel } from '../../components/shared/AccountSettingsPanel';
import { ApplicationCancellationButton } from '../../components/shared/ApplicationCancellationButton';
import { ChatPanel } from '../../components/shared/ChatPanel';
import { useDocumentViewer } from '../../components/shared/DocumentViewer';
import { DocumentChecklist, DocumentFileField, type DocumentUpload } from '../../components/shared/DocumentChecklist';
import { EmptyState, ErrorBanner, LoadingSkeleton, SafeImage, UserAvatar } from '../../components/ui/SharedUI';
import { Alert, Badge, Button, Card, DescriptionList, Field, Input, NumberInput, PageHeader, SectionHeader, Select, Textarea, cn, type Tone, NikInput } from '../../components/ui/primitives';
import { APPLICATION_STAGE_LABELS, DOCUMENT_CATEGORY_LABELS, formatRupiah, getRequiredCustomerDocumentCategories, isAkadLockedStage, humanizeStageCodes } from '../../shared/domain';
import { ApplicationStepper, CLOSED_STAGES, NextStepCard, computeNextStep } from './ConsumerProgress';
import { nikError, normalizePhoneStrict } from '../../shared/identityNumbers';
import { useGreeting } from '../../lib/useGreeting';
import { useRealtimeRefresh } from '../../lib/realtime';
import type {
  Application,
  ApplicationStatusHistory,
  Customer,
  CustomerEmploymentType,
  CustomerMaritalStatus,
  DocumentCategory,
  DocumentRecord,
  HouseType,
  HouseUnit,
  NotificationItem,
  Project,
  Survey,
} from '../../shared/types';

interface KonsumenOverviewData {
  customer: Customer;
  marketing: { id: string; name: string; phone: string; email: string; position: string } | null;
  applications: Application[];
  histories: ApplicationStatusHistory[];
  documents: DocumentRecord[];
  surveys: Survey[];
  notifications: NotificationItem[];
  projects: Project[];
  houseTypes: HouseType[];
  houseUnits: HouseUnit[];
}

const SIDEBAR_ITEMS: SidebarNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Beranda', shortLabel: 'Beranda' },
  { id: 'progres', label: 'Progres Pengajuan', icon: CheckCircle2, group: 'Proses rumah', shortLabel: 'Progres' },
  { id: 'rumah', label: 'Rumah Pilihan', icon: Home, group: 'Proses rumah' },
  { id: 'survey', label: 'Jadwal Survei', icon: CalendarDays, group: 'Proses rumah' },
  { id: 'pengajuan', label: 'Pengajuan Rumah', icon: ClipboardList, group: 'Proses rumah' },
  { id: 'dokumen', label: 'Upload Dokumen', icon: FileUp, group: 'Proses rumah', shortLabel: 'Dokumen' },
  { id: 'chat', label: 'Chat Marketing', icon: MessageSquare, group: 'Akun', shortLabel: 'Chat' },
  { id: 'notifikasi', label: 'Notifikasi', icon: Bell, group: 'Akun' },
  { id: 'profil', label: 'Profil Saya', icon: User, group: 'Akun' },
];

const SURVEY_STATUS: Record<string, { label: string; tone: Tone }> = {
  MENUNGGU_PEGAWAI: { label: 'Menunggu Marketing PJ', tone: 'warning' },
  MENUNGGU_KONSUMEN: { label: 'Menunggu keputusan Anda', tone: 'accent' },
  DIJADWALKAN: { label: 'Terjadwal', tone: 'success' },
  SELESAI: { label: 'Selesai', tone: 'neutral' },
  DIBATALKAN: { label: 'Dibatalkan', tone: 'danger' },
};

function stageTone(stage: Application['stage']): Tone {
  if (CLOSED_STAGES.includes(stage)) return 'danger';
  if (isAkadLockedStage(stage) || stage === 'SP3K') return 'success';
  return 'info';
}


const formatDateTime = (value: string) => new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

export function KonsumenPortal() {
  const greeting = useGreeting();
  const { addToast, authUser } = useApp();
  const [section, setSection] = useState('dashboard');
  const [data, setData] = useState<KonsumenOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [profileForm, setProfileForm] = useState({
    nik: '',
    address: '',
    occupation: '',
    employmentType: 'KARYAWAN_PNS' as CustomerEmploymentType,
    maritalStatus: 'BELUM_MENIKAH_CERAI' as CustomerMaritalStatus,
    monthlyIncome: 0,
    familyInfo: '',
  });
  const [appForm, setAppForm] = useState({ projectId: '', houseTypeId: '', houseUnitId: '', additionalNotes: '' });
  const [surveyForm, setSurveyForm] = useState({ scheduledAt: '', locationNote: '', customerNote: '' });
  const [initialDocuments, setInitialDocuments] = useState<{ KTP: DocumentUpload | null; KK: DocumentUpload | null }>({ KTP: null, KK: null });
  const [docAppId, setDocAppId] = useState('');
  const [busy, setBusy] = useState(false);
  const { openDocument, viewer: documentViewer } = useDocumentViewer();

  /** Isi formulir profil terakhir yang berasal dari server; dipakai untuk tahu apakah pengguna sedang mengedit. */
  const loadedProfileRef = useRef<string>('');
  const profileFormRef = useRef(profileForm);
  profileFormRef.current = profileForm;

  /** background = muat ulang real-time: tanpa skeleton, error tidak menggantikan data, isian tidak ditimpa. */
  const fetchOverview = useCallback(async (background: boolean) => {
    if (!background) {
      setLoading((current) => current && !data);
      setError('');
    }
    try {
      const resp = await fetch('/api/konsumen/overview', { credentials: 'include' });
      const json = await resp.json();
      if (!resp.ok) {
        if (!background) setError(json.error || 'Gagal memuat data konsumen.');
        return;
      }
      setData(json);
      setError('');
      const nextProfile = {
        nik: json.customer.nik || '',
        address: json.customer.address || '',
        occupation: json.customer.occupation || '',
        employmentType: json.customer.employmentType
          || (json.customer.occupation.toLowerCase().includes('wiraswasta') ? 'WIRASWASTA' : 'KARYAWAN_PNS'),
        maritalStatus: json.customer.maritalStatus
          || (json.customer.familyInfo.toLowerCase().includes('menikah') && !json.customer.familyInfo.toLowerCase().includes('belum') ? 'MENIKAH' : 'BELUM_MENIKAH_CERAI'),
        monthlyIncome: json.customer.monthlyIncome || 0,
        familyInfo: json.customer.familyInfo || '',
      };
      // Formulir profil hanya diisi ulang bila pengguna tidak sedang mengubahnya.
      const editing = background && loadedProfileRef.current !== '' && JSON.stringify(profileFormRef.current) !== loadedProfileRef.current;
      if (!editing) {
        setProfileForm(nextProfile);
        loadedProfileRef.current = JSON.stringify(nextProfile);
      }
      if (!appForm.projectId && json.projects?.[0]) {
        setAppForm((prev) => ({ ...prev, projectId: json.projects[0].id, houseTypeId: json.houseTypes?.[0]?.id || '' }));
      }
      if (!docAppId && json.applications?.[0]) setDocAppId(json.applications[0].id);
    } catch {
      if (!background) setError('Gagal terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      if (!background) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appForm.projectId, docAppId]);

  const loadData = useCallback(() => fetchOverview(false), [fetchOverview]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time: dokumen/status yang diubah Admin atau Marketing langsung tampil tanpa refresh halaman.
  useRealtimeRefresh(() => fetchOverview(true));

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await fetch('/api/konsumen/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(profileForm),
      });
      if (resp.ok) {
        addToast('success', 'Data konsumen diperbarui.');
        await loadData();
      } else {
        const d = await resp.json();
        addToast('error', d.error || 'Gagal menyimpan profil.');
      }
    } catch {
      addToast('error', 'Gagal terhubung ke server. Perubahan Anda belum tersimpan.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitSurvey = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch('/api/konsumen/surveys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...surveyForm, scheduledAt: new Date(surveyForm.scheduledAt).toISOString() }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal mengirim permintaan jadwal survei.');
        return;
      }
      setSurveyForm({ scheduledAt: '', locationNote: '', customerNote: '' });
      addToast('success', 'Permintaan jadwal survei dikirim kepada Marketing PJ.');
      await loadData();
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  };

  const profileGaps = data
    ? [
        nikError(profileForm.nik.trim()) && 'NIK (16 angka)',
        profileForm.address.trim().length < 5 && 'alamat',
        profileForm.occupation.trim().length < 2 && 'pekerjaan',
        !normalizePhoneStrict(data.customer.phone).ok && 'nomor HP (62…, 12–14 angka)',
        !data.customer.email.includes('@') && 'email',
      ].filter(Boolean) as string[]
    : [];

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    if (!initialDocuments.KTP || !initialDocuments.KK) {
      addToast('error', 'Lampirkan berkas KTP dan Kartu Keluarga untuk mengajukan rumah.');
      return;
    }
    if (profileGaps.length > 0) {
      addToast('error', `Lengkapi ${profileGaps.join(', ')} pada profil sebelum mengajukan rumah.`);
      setSection('profil');
      return;
    }
    setBusy(true);
    try {
      const resp = await fetch('/api/konsumen/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...appForm,
          applicantName: data.customer.name,
          nik: profileForm.nik,
          applicantPhone: data.customer.phone,
          applicantEmail: data.customer.email,
          address: profileForm.address,
          occupation: profileForm.occupation,
          monthlyIncome: Number(profileForm.monthlyIncome || data.customer.monthlyIncome || 0),
          familyInfo: profileForm.familyInfo || '',
          initialDocuments: { KTP: initialDocuments.KTP, KK: initialDocuments.KK },
        }),
      });
      const json = await resp.json();
      if (resp.ok) {
        addToast('success', `Pengajuan ${json.application.applicationNumber} berhasil dikirim.`);
        setInitialDocuments({ KTP: null, KK: null });
        await loadData();
        setSection('progres');
      } else {
        addToast('error', json.error || 'Gagal mengirim pengajuan.');
      }
    } catch {
      addToast('error', 'Gagal terhubung ke server. Data formulir Anda tetap tersimpan.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadDoc = async (category: DocumentCategory, upload: DocumentUpload, description?: string): Promise<boolean> => {
    if (!docAppId) {
      addToast('error', 'Pilih pengajuan terlebih dahulu.');
      return false;
    }
    setBusy(true);
    try {
      const resp = await fetch('/api/konsumen/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ applicationId: docAppId, category, description: description || '', ...upload }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        addToast('error', json.error || 'Gagal mengunggah dokumen.');
        return false;
      }
      addToast('success', `${DOCUMENT_CATEGORY_LABELS[category] || 'Dokumen'} berhasil diunggah dan menunggu verifikasi.`);
      await loadData();
      return true;
    } catch {
      addToast('error', 'Gagal terhubung ke server.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitDocuments = async () => {
    if (!docAppId) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/workflow/applications/${docAppId}/submit-documents`, { method: 'POST', credentials: 'include' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Dokumen belum dapat disubmit.');
      addToast('success', 'Dokumen lengkap berhasil disubmit ke bank.');
      await loadData();
    } catch (submitError) {
      addToast('error', submitError instanceof Error ? submitError.message : 'Gagal submit dokumen.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkNotificationsRead = async () => {
    try {
      await fetch('/api/konsumen/notifications/read', { method: 'POST', credentials: 'include' });
      await loadData();
    } catch {
      addToast('error', 'Gagal memperbarui notifikasi.');
    }
  };

  const handleRespondSurvey = async (surveyId: string, accepted: boolean) => {
    const survey = data?.surveys.find((entry) => entry.id === surveyId);
    if (!survey) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/konsumen/surveys/${surveyId}/respond`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ accepted }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal menyimpan keputusan jadwal survei.');
        return;
      }
      addToast(
        accepted ? 'success' : 'info',
        accepted
          ? 'Jadwal rekomendasi Marketing PJ disetujui.'
          : `Jadwal tetap sesuai pilihan Anda: ${formatDateTime(survey.scheduledAt)} di ${survey.locationNote}.`
      );
      await loadData();
    } catch {
      addToast('error', 'Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------- Turunan data
  const sortedApplications = [...(data?.applications || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const currentActiveApplication = sortedApplications.find((application) => !['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'SERAH_TERIMA', 'DIBATALKAN'].includes(application.stage));
  const akadApplication = sortedApplications.find((application) => isAkadLockedStage(application.stage));
  const lockedApplication = currentActiveApplication || akadApplication;
  const activeApp = currentActiveApplication || sortedApplications[0];
  const activeHouseType = data?.houseTypes.find((h) => h.id === (activeApp?.houseTypeId || data?.customer.interestedProductId));
  const legacyEmploymentType = data?.customer.occupation.toLowerCase().includes('wiraswasta') ? 'WIRASWASTA' : 'KARYAWAN_PNS';
  const legacyMaritalStatus = data?.customer.familyInfo.toLowerCase().includes('menikah') && !data?.customer.familyInfo.toLowerCase().includes('belum') ? 'MENIKAH' : 'BELUM_MENIKAH_CERAI';
  const requiredDocCategories = data
    ? getRequiredCustomerDocumentCategories(data.customer.employmentType || legacyEmploymentType, data.customer.maritalStatus || legacyMaritalStatus)
    : [];
  const selectedDocApplication = data?.applications.find((application) => application.id === docAppId);
  const hasSurveyRequest = Boolean(data?.surveys.some((survey) => survey.status !== 'DIBATALKAN'));
  const hasOpenSurveyRequest = Boolean(data?.surveys.some((survey) => survey.status === 'MENUNGGU_PEGAWAI' || survey.status === 'MENUNGGU_KONSUMEN'));
  const activeDocs = (data?.documents || []).filter((document) => document.applicationId === activeApp?.id);
  const latestByCategory = (category: DocumentCategory) =>
    activeDocs.filter((document) => document.category === category).sort((a, b) => b.revisionNumber - a.revisionNumber)[0];
  const docSummary = {
    verified: requiredDocCategories.filter((category) => latestByCategory(category)?.status === 'TERVERIFIKASI').length,
    revision: requiredDocCategories.filter((category) => latestByCategory(category)?.status === 'PERLU_REVISI').length,
    total: requiredDocCategories.length,
  };
  const nextStep = data
    ? computeNextStep({ surveys: data.surveys, activeApplication: currentActiveApplication, latestApplication: sortedApplications[0], documents: data.documents, requiredCategories: requiredDocCategories })
    : null;
  const unitsForType = (data?.houseUnits || []).filter((unit) => unit.houseTypeId === appForm.houseTypeId && unit.status === 'TERSEDIA');
  const minSchedule = new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 16);

  return (
    <DashboardLayout
      portalTitle="Portal Konsumen"
      items={SIDEBAR_ITEMS}
      activeSection={section}
      onSelectSection={setSection}
      notifications={data?.notifications || []}
      onReloadNotifications={loadData}
      notificationSection="notifikasi"
      mobilePrimaryIds={['dashboard', 'progres', 'dokumen', 'chat']}
    >
      {documentViewer}
      {loading && <LoadingSkeleton rows={5} />}
      {!loading && error && <ErrorBanner message={error} onRetry={loadData} />}

      {!loading && !error && data && (
        <>
          {/* ============================================================ Dashboard */}
          {section === 'dashboard' && (
            <div className="space-y-6">
              {authUser?.pendingEmail && (
                <Alert tone="warning" title="Email login baru menunggu konfirmasi" action={<Button size="sm" variant="secondary" onClick={() => setSection('profil')}>Konfirmasi di Profil Saya</Button>}>
                  Masukkan kode yang dikirim ke {authUser.pendingEmail}. Sampai dikonfirmasi, gunakan email {authUser.email} untuk masuk.
                </Alert>
              )}
              <PageHeader
                title={`${greeting}, ${(authUser?.nickname || data.customer.name).split(' ')[0]}`}
                description={activeApp ? `Pengajuan ${activeApp.applicationNumber} · ${activeHouseType?.name || 'rumah pilihan Anda'}` : 'Selamat datang di portal konsumen.'}
              />
              {nextStep && <NextStepCard step={nextStep} onNavigate={setSection} />}

              <div className="grid gap-6 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <SectionHeader
                    title="Progres pengajuan"
                    description={activeApp ? APPLICATION_STAGE_LABELS[activeApp.stage] : 'Belum ada pengajuan'}
                    actions={activeApp && <Button variant="ghost" size="sm" onClick={() => setSection('progres')}>Lihat detail</Button>}
                  />
                  <div className="mt-6">
                    {activeApp ? <ApplicationStepper application={activeApp} /> : <p className="text-sm text-ink-muted">Progres akan tampil setelah Anda mengajukan rumah.</p>}
                  </div>
                  {activeApp && requiredDocCategories.length > 0 && (
                    <div className="mt-6 grid grid-cols-3 divide-x divide-line rounded-xl border border-line">
                      {[
                        { label: 'Dokumen diterima', value: `${docSummary.verified}/${docSummary.total}` },
                        { label: 'Perlu revisi', value: docSummary.revision },
                        { label: 'Status KPR', value: activeApp.bankApprovalStatus.replace(/_/g, ' ').toLowerCase() },
                      ].map((item) => (
                        <div key={item.label} className="px-4 py-3">
                          <p className="text-xs text-ink-muted">{item.label}</p>
                          <p className="mt-0.5 truncate text-sm font-semibold capitalize tabular-nums text-ink">{item.value}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card>
                  <SectionHeader title="Marketing PJ Anda" />
                  {data.marketing ? (
                    <div className="mt-4">
                      <div className="flex items-center gap-3">
                        <UserAvatar name={data.marketing.name} className="h-11 w-11" />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{data.marketing.name}</p>
                          <p className="truncate text-sm text-ink-muted">{data.marketing.position}</p>
                        </div>
                      </div>
                      <ul className="mt-4 space-y-2 text-sm text-ink-soft">
                        {data.marketing.phone && <li className="flex items-center gap-2"><Phone className="h-4 w-4 text-ink-muted" aria-hidden="true" /><span className="tabular-nums">{data.marketing.phone}</span></li>}
                        {data.marketing.email && <li className="flex items-center gap-2"><Mail className="h-4 w-4 text-ink-muted" aria-hidden="true" /><span className="truncate">{data.marketing.email}</span></li>}
                      </ul>
                      <Button className="mt-5 w-full" variant="secondary" icon={MessageSquare} onClick={() => setSection('chat')}>Chat marketing</Button>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-ink-muted">Marketing PJ belum ditetapkan.</p>
                  )}
                </Card>
              </div>

              <Card>
                <SectionHeader title="Notifikasi terbaru" actions={<Button variant="ghost" size="sm" onClick={() => setSection('notifikasi')}>Semua</Button>} />
                {data.notifications.length === 0 ? (
                  <p className="mt-4 text-sm text-ink-muted">Belum ada notifikasi.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-line">
                    {data.notifications.slice(0, 4).map((notification) => (
                      <li key={notification.id} className="flex gap-3 py-3">
                        <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', notification.isRead ? 'bg-line-strong' : 'bg-brand')} aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink">{notification.title}</p>
                          <p className="mt-0.5 line-clamp-2 text-sm text-ink-soft">{notification.message}</p>
                          <p className="mt-1 text-xs tabular-nums text-ink-muted">{formatDateTime(notification.createdAt)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}

          {/* ============================================================ Jadwal survei */}
          {section === 'survey' && (
            <div className="space-y-6">
              <PageHeader title="Jadwal survei" description="Pilih waktu dan tempat. Marketing PJ akan menyetujui atau mengusulkan jadwal lain." />
              <div className="grid gap-6 lg:grid-cols-5">
                <Card className="lg:col-span-2">
                  <SectionHeader title="Ajukan jadwal baru" />
                  {hasOpenSurveyRequest && (
                    <div className="mt-4"><Alert tone="warning">Selesaikan konfirmasi jadwal yang sedang berjalan sebelum mengajukan jadwal baru.</Alert></div>
                  )}
                  <form onSubmit={handleSubmitSurvey} className="mt-5 space-y-4">
                    <Field label="Tanggal dan waktu" htmlFor="ks-survey-time" required>
                      <Input id="ks-survey-time" type="datetime-local" required min={minSchedule} value={surveyForm.scheduledAt} onChange={(e) => setSurveyForm({ ...surveyForm, scheduledAt: e.target.value })} disabled={hasOpenSurveyRequest} />
                    </Field>
                    <Field label="Tempat pertemuan" htmlFor="ks-survey-place" required hint="Contoh: lokasi proyek atau kantor pemasaran.">
                      <Input id="ks-survey-place" required minLength={3} maxLength={300} value={surveyForm.locationNote} onChange={(e) => setSurveyForm({ ...surveyForm, locationNote: e.target.value })} disabled={hasOpenSurveyRequest} />
                    </Field>
                    <Field label="Catatan" htmlFor="ks-survey-note">
                      <Textarea id="ks-survey-note" rows={3} maxLength={1000} value={surveyForm.customerNote} onChange={(e) => setSurveyForm({ ...surveyForm, customerNote: e.target.value })} disabled={hasOpenSurveyRequest} />
                    </Field>
                    <Button type="submit" loading={busy} disabled={hasOpenSurveyRequest} className="w-full">Kirim permintaan survei</Button>
                  </form>
                </Card>

                <div className="space-y-4 lg:col-span-3">
                  {data.surveys.length === 0 ? (
                    <EmptyState icon={CalendarDays} title="Belum ada jadwal survei" description="Permintaan jadwal Anda akan tampil di sini." />
                  ) : (
                    data.surveys.map((survey) => {
                      const status = SURVEY_STATUS[survey.status] || { label: survey.status, tone: 'neutral' as Tone };
                      return (
                        <Card key={survey.id} as="article" className={cn(survey.status === 'MENUNGGU_KONSUMEN' && 'ring-2 ring-accent/40')}>
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="font-semibold text-ink">{formatDateTime(survey.scheduledAt)}</p>
                              <p className="text-sm text-ink-muted">{survey.locationNote}</p>
                            </div>
                            <Badge tone={status.tone}>{status.label}</Badge>
                          </div>
                          {survey.customerNote && <p className="mt-3 text-sm text-ink-soft">Catatan Anda: {survey.customerNote}</p>}
                          {survey.recommendedAt && survey.recommendedLocationNote && (
                            <div className="mt-4 rounded-xl bg-accent-soft p-4">
                              <p className="text-xs font-semibold uppercase tracking-wide text-accent-strong">Rekomendasi Marketing PJ</p>
                              <p className="mt-1 font-semibold text-ink">{formatDateTime(survey.recommendedAt)} · {survey.recommendedLocationNote}</p>
                              {survey.recommendationNote && <p className="mt-1 text-sm text-ink-soft">{survey.recommendationNote}</p>}
                            </div>
                          )}
                          {survey.decisionNote && <p className="mt-3 text-xs text-ink-muted">{survey.decisionNote}</p>}
                          {survey.status === 'MENUNGGU_KONSUMEN' && (
                            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                              <Button disabled={busy} onClick={() => handleRespondSurvey(survey.id, true)}>Setujui rekomendasi</Button>
                              <Button variant="secondary" disabled={busy} onClick={() => handleRespondSurvey(survey.id, false)}>Tetap jadwal awal</Button>
                            </div>
                          )}
                        </Card>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ============================================================ Profil */}
          {section === 'profil' && (
            <div className="space-y-6">
              <PageHeader title="Profil saya" description="Data akun dan data konsumen yang dipakai untuk pengajuan KPR." />
              <AccountSettingsPanel onProfileUpdated={loadData} />
              <Card>
                <SectionHeader title="Data konsumen" description="NIK, alamat, dan pekerjaan wajib lengkap sebelum mengajukan rumah." />
                <form onSubmit={handleSaveProfile} className="mt-6 space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="NIK (KTP)" htmlFor="kp-nik" required hint="16 angka sesuai KTP.">
                      <NikInput id="kp-nik" required value={profileForm.nik} onValueChange={(value) => setProfileForm({ ...profileForm, nik: value })} className="font-mono" />
                    </Field>
                    <Field label="Pekerjaan" htmlFor="kp-occ" required>
                      <Input id="kp-occ" value={profileForm.occupation} onChange={(e) => setProfileForm({ ...profileForm, occupation: e.target.value })} />
                    </Field>
                    <Field label="Jenis pekerjaan" htmlFor="kp-employment-type" hint="Menentukan dokumen KPR yang diminta.">
                      <Select id="kp-employment-type" value={profileForm.employmentType} onChange={(e) => setProfileForm({ ...profileForm, employmentType: e.target.value as CustomerEmploymentType })}>
                        <option value="KARYAWAN_PNS">Karyawan tetap / PNS</option>
                        <option value="WIRASWASTA">Wiraswasta</option>
                      </Select>
                    </Field>
                    <Field label="Status pernikahan" htmlFor="kp-marital-status">
                      <Select id="kp-marital-status" value={profileForm.maritalStatus} onChange={(e) => setProfileForm({ ...profileForm, maritalStatus: e.target.value as CustomerMaritalStatus })}>
                        <option value="MENIKAH">Menikah</option>
                        <option value="BELUM_MENIKAH_CERAI">Belum menikah / cerai</option>
                      </Select>
                    </Field>
                    <Field label="Penghasilan per bulan (Rp)" htmlFor="kp-inc">
                      <NumberInput id="kp-inc" min={0} inputMode="numeric" value={profileForm.monthlyIncome} onValueChange={(monthlyIncome) => setProfileForm({ ...profileForm, monthlyIncome })} className="tabular-nums" />
                    </Field>
                    <Field label="Informasi keluarga" htmlFor="kp-fam">
                      <Input id="kp-fam" value={profileForm.familyInfo} onChange={(e) => setProfileForm({ ...profileForm, familyInfo: e.target.value })} />
                    </Field>
                  </div>
                  <Field label="Alamat domisili" htmlFor="kp-addr" required>
                    <Textarea id="kp-addr" rows={2} value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} />
                  </Field>
                  <div className="flex justify-end border-t border-line pt-5">
                    <Button type="submit" loading={busy}>Simpan data konsumen</Button>
                  </div>
                </form>
              </Card>
            </div>
          )}

          {/* ============================================================ Rumah pilihan */}
          {section === 'rumah' && (
            <div className="space-y-6">
              <PageHeader title="Rumah pilihan" description="Bandingkan tipe rumah lalu ajukan yang paling sesuai." />
              <div className="grid gap-6 md:grid-cols-2">
                {data.houseTypes.map((houseType) => {
                  const available = data.houseUnits.filter((unit) => unit.houseTypeId === houseType.id && unit.status === 'TERSEDIA').length;
                  const chosen = activeApp?.houseTypeId === houseType.id;
                  return (
                    <Card key={houseType.id} as="article" padded={false} className={cn('overflow-hidden', chosen && 'ring-2 ring-brand/30')}>
                      <div className="aspect-[16/10] bg-brand-soft">
                        <SafeImage src={houseType.imageUrl} alt={`Tipe ${houseType.name}`} className="h-full w-full object-cover" />
                      </div>
                      <div className="p-5">
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="font-display text-lg font-bold text-ink">{houseType.name}</h3>
                          {chosen ? <Badge tone="info">Pilihan Anda</Badge> : <Badge tone={available > 0 ? 'success' : 'neutral'}>{available > 0 ? `${available} unit tersedia` : 'Unit habis'}</Badge>}
                        </div>
                        <p className="mt-1 font-display text-lg font-semibold tabular-nums text-brand-fg">{houseType.price > 0 ? formatRupiah(houseType.price) : houseType.priceNote}</p>
                        <p className="mt-2 text-sm text-ink-muted tabular-nums">LT {houseType.landArea} m² · LB {houseType.buildingArea} m² · {houseType.bedrooms} KT · {houseType.bathrooms} KM</p>
                        {!lockedApplication && (
                          <Button
                            className="mt-4 w-full"
                            variant="secondary"
                            onClick={() => {
                              setAppForm((prev) => ({ ...prev, houseTypeId: houseType.id, houseUnitId: '' }));
                              setSection('pengajuan');
                            }}
                          >
                            Ajukan tipe ini
                          </Button>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {/* ============================================================ Pengajuan */}
          {section === 'pengajuan' && (
            <div className="space-y-6">
              <PageHeader title="Pengajuan rumah" description={lockedApplication ? 'Detail pengajuan yang sedang berjalan.' : 'Pilih rumah dan lampirkan KTP & Kartu Keluarga.'} />
              {lockedApplication ? (
                <Card>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-xs text-ink-muted">{lockedApplication.applicationNumber}</p>
                      <h2 className="mt-1 font-display text-lg font-bold text-ink">
                        {isAkadLockedStage(lockedApplication.stage) ? 'Pengajuan sudah akad' : 'Pengajuan sedang berjalan'}
                      </h2>
                    </div>
                    <Badge tone={stageTone(lockedApplication.stage)}>{APPLICATION_STAGE_LABELS[lockedApplication.stage]}</Badge>
                  </div>
                  {isAkadLockedStage(lockedApplication.stage) && (
                    <div className="mt-4"><Alert tone="success">Pengajuan Anda sudah terverifikasi akad. Pengajuan baru tidak dapat dibuat dan pengajuan ini tidak dapat dibatalkan.</Alert></div>
                  )}
                  <div className="mt-6">
                    <DescriptionList
                      items={[
                        { label: 'Tipe rumah', value: data.houseTypes.find((house) => house.id === lockedApplication.houseTypeId)?.name },
                        { label: 'Harga', value: formatRupiah(data.houseTypes.find((house) => house.id === lockedApplication.houseTypeId)?.price || 0) },
                        { label: 'Unit', value: data.houseUnits.find((unit) => unit.id === lockedApplication.houseUnitId)?.blockCode || 'Dipilihkan Marketing' },
                        { label: 'Tanggal pengajuan', value: formatDateTime(lockedApplication.createdAt) },
                      ]}
                    />
                  </div>
                  <div className="mt-6 border-t border-line pt-5">
                    <p className="text-sm font-semibold text-ink">Berkas awal</p>
                    <ul className="mt-3 space-y-2">
                      {data.documents.filter((document) => document.applicationId === lockedApplication.id && ['KTP', 'KK'].includes(document.category)).map((document) => (
                        <li key={document.id} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5">
                          <span className="min-w-0 truncate text-sm text-ink-soft">{DOCUMENT_CATEGORY_LABELS[document.category]} · {document.originalName}</span>
                          <Button variant="ghost" size="sm" onClick={() => openDocument({ url: `/api/documents/${document.id}/file`, fileName: document.originalName, mimeType: document.mimeType, title: DOCUMENT_CATEGORY_LABELS[document.category] })}>Lihat</Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="mt-6">
                    <ApplicationCancellationButton application={lockedApplication} mode="consumer" onReload={loadData} onNotify={addToast} />
                  </div>
                </Card>
              ) : (
                <div className="grid gap-6 lg:grid-cols-3">
                  <Card className="lg:col-span-2">
                    {!hasSurveyRequest && (
                      <div className="mb-5">
                        <Alert tone="warning" action={<Button size="sm" variant="secondary" onClick={() => setSection('survey')}>Buat jadwal</Button>}>
                          Ajukan jadwal survei terlebih dahulu, lalu lanjutkan pengajuan rumah.
                        </Alert>
                      </div>
                    )}
                    {profileGaps.length > 0 && (
                      <div className="mb-5">
                        <Alert tone="warning" action={<Button size="sm" variant="secondary" onClick={() => setSection('profil')}>Lengkapi</Button>}>
                          Profil belum lengkap: {profileGaps.join(', ')}.
                        </Alert>
                      </div>
                    )}
                    <form onSubmit={handleSubmitApplication} className="space-y-5">
                      <Field label="Proyek perumahan" htmlFor="ka-proj" required>
                        <Select id="ka-proj" value={appForm.projectId} onChange={(e) => setAppForm({ ...appForm, projectId: e.target.value })}>
                          {data.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                        </Select>
                      </Field>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Tipe rumah" htmlFor="ka-type" required>
                          <Select id="ka-type" value={appForm.houseTypeId} onChange={(e) => setAppForm({ ...appForm, houseTypeId: e.target.value, houseUnitId: '' })}>
                            {data.houseTypes.map((houseType) => <option key={houseType.id} value={houseType.id}>{houseType.name}</option>)}
                          </Select>
                        </Field>
                        <Field label="Unit" htmlFor="ka-unit" hint={unitsForType.length === 0 ? 'Belum ada unit tersedia — Marketing akan memilihkan.' : 'Opsional.'}>
                          <Select id="ka-unit" value={appForm.houseUnitId} onChange={(e) => setAppForm({ ...appForm, houseUnitId: e.target.value })}>
                            <option value="">Pilihkan oleh Marketing</option>
                            {unitsForType.map((unit) => <option key={unit.id} value={unit.id}>{unit.blockCode}</option>)}
                          </Select>
                        </Field>
                      </div>
                      <div className="border-t border-line pt-5">
                        <p className="text-sm font-semibold text-ink">Persyaratan awal</p>
                        <p className="mt-0.5 text-xs text-ink-muted">PDF, JPG, atau PNG — maksimal 3 MB per berkas.</p>
                        <div className="mt-4 grid gap-4 sm:grid-cols-2">
                          <DocumentFileField id="ka-ktp" label="KTP" required autoName={{ category: 'KTP', customerName: data.customer.name }} value={initialDocuments.KTP} onChange={(upload) => setInitialDocuments((previous) => ({ ...previous, KTP: upload }))} onError={(message) => addToast('error', message)} />
                          <DocumentFileField id="ka-kk" label="Kartu Keluarga" required autoName={{ category: 'KK', customerName: data.customer.name }} value={initialDocuments.KK} onChange={(upload) => setInitialDocuments((previous) => ({ ...previous, KK: upload }))} onError={(message) => addToast('error', message)} />
                        </div>
                      </div>
                      <Field label="Informasi tambahan" htmlFor="ka-notes" hint="Mis. rencana KPR syariah 15 tahun.">
                        <Textarea id="ka-notes" rows={3} value={appForm.additionalNotes} onChange={(e) => setAppForm({ ...appForm, additionalNotes: e.target.value })} />
                      </Field>
                      <div className="flex justify-end border-t border-line pt-5">
                        <Button type="submit" size="lg" loading={busy} disabled={!hasSurveyRequest}>Kirim pengajuan</Button>
                      </div>
                    </form>
                  </Card>

                  <Card className="h-fit">
                    <SectionHeader title="Riwayat pengajuan" />
                    {sortedApplications.length === 0 ? (
                      <p className="mt-3 text-sm text-ink-muted">Belum ada pengajuan sebelumnya.</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-line">
                        {sortedApplications.map((application) => (
                          <li key={application.id} className="py-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs text-ink-muted">{application.applicationNumber}</span>
                              <Badge tone={stageTone(application.stage)}>{APPLICATION_STAGE_LABELS[application.stage]}</Badge>
                            </div>
                            {(application.cancellationReason || application.reviewNote) && (
                              <p className="mt-1 text-xs text-ink-soft">Alasan: {application.cancellationReason || application.reviewNote}</p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              )}
            </div>
          )}

          {/* ============================================================ Dokumen */}
          {section === 'dokumen' && (
            <div className="space-y-6">
              <PageHeader
                title="Dokumen persyaratan"
                description="Berkas Anda disimpan privat dan hanya dapat dibuka oleh Anda, Marketing PJ, dan Admin."
                actions={data.applications.length > 1 && (
                  <Select aria-label="Pilih pengajuan" value={docAppId} onChange={(e) => setDocAppId(e.target.value)} className="w-auto min-w-56">
                    {data.applications.map((application) => (
                      <option key={application.id} value={application.id}>{application.applicationNumber} · {APPLICATION_STAGE_LABELS[application.stage]}</option>
                    ))}
                  </Select>
                )}
              />
              {data.applications.length === 0 ? (
                <EmptyState icon={FileUp} title="Belum ada pengajuan" description="Buat pengajuan rumah terlebih dahulu sebelum mengunggah dokumen persyaratan." actionLabel="Buat pengajuan" onAction={() => setSection('pengajuan')} />
              ) : selectedDocApplication && (
                <DocumentChecklist
                  application={selectedDocApplication}
                  requiredCategories={requiredDocCategories}
                  documents={data.documents}
                  customerUserId={data.customer.userId}
                  customerName={data.customer.name}
                  viewer="consumer"
                  busy={busy}
                  onUpload={handleUploadDoc}
                  onView={(d) => openDocument({ url: `/api/documents/${d.id}/file`, fileName: d.originalName, mimeType: d.mimeType, title: DOCUMENT_CATEGORY_LABELS[d.category] || d.category })}
                  onSubmitDocuments={handleSubmitDocuments}
                />
              )}
            </div>
          )}

          {/* ============================================================ Progres */}
          {section === 'progres' && (
            <div className="space-y-6">
              <PageHeader title="Progres pengajuan" description="Pantau setiap tahap pengajuan rumah dan KPR Anda." />
              {sortedApplications.length === 0 ? (
                <EmptyState icon={ClipboardList} title="Belum ada pengajuan" description="Ajukan unit rumah untuk memulai pelacakan progres." actionLabel="Ajukan sekarang" onAction={() => setSection('pengajuan')} />
              ) : (
                sortedApplications.map((app) => {
                  const appHistories = [...data.histories.filter((h) => h.applicationId === app.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
                  const appSurveys = data.surveys.filter((s) => s.applicationId === app.id);
                  const houseType = data.houseTypes.find((house) => house.id === app.houseTypeId);
                  return (
                    <Card key={app.id} as="article">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-5">
                        <div>
                          <p className="font-mono text-xs text-ink-muted">{app.applicationNumber}</p>
                          <h2 className="mt-1 font-display text-lg font-bold text-ink">{houseType?.name || 'Pengajuan rumah'}</h2>
                          <p className="text-sm text-ink-muted">Diajukan {formatDateTime(app.createdAt)}</p>
                        </div>
                        <Badge tone={stageTone(app.stage)}>{APPLICATION_STAGE_LABELS[app.stage]}</Badge>
                      </div>

                      {app.stage === 'PENGAJUAN_DITOLAK' && app.reviewNote && <div className="mt-5"><Alert tone="danger" title="Pengajuan ditolak Marketing PJ">{app.reviewNote}</Alert></div>}
                      {app.stage === 'SLIK_TIDAK_LOLOS' && app.slikOutcomeNote && <div className="mt-5"><Alert tone="danger" title="Tidak lolos SLIK OJK">{app.slikOutcomeNote}</Alert></div>}
                      {app.stage === 'DIBATALKAN' && <div className="mt-5"><Alert tone="danger" title="Pengajuan dibatalkan">{app.cancellationReason || 'Alasan pembatalan tercatat pada riwayat proses.'}</Alert></div>}

                      {!CLOSED_STAGES.includes(app.stage) && (
                        <div className="mt-6"><ApplicationStepper application={app} /></div>
                      )}

                      <div className="mt-6 grid gap-6 border-t border-line pt-6 lg:grid-cols-5">
                        <div className="lg:col-span-3">
                          <h3 className="text-sm font-semibold text-ink">Riwayat proses</h3>
                          {appHistories.length === 0 ? (
                            <p className="mt-3 text-sm text-ink-muted">Riwayat proses belum tersedia.</p>
                          ) : (
                            <ol className="mt-4 space-y-4">
                              {appHistories.map((history, index) => (
                                <li key={history.id} className="relative pl-6">
                                  <span className={cn('absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full', index === 0 ? 'bg-accent ring-4 ring-accent-soft' : 'bg-line-strong')} aria-hidden="true" />
                                  {index < appHistories.length - 1 && <span className="absolute left-[4.5px] top-5 h-[calc(100%+0.5rem)] w-px bg-line" aria-hidden="true" />}
                                  <p className="text-sm font-medium text-ink">{APPLICATION_STAGE_LABELS[history.stage]}</p>
                                  <p className="mt-0.5 text-sm text-ink-soft">{humanizeStageCodes(history.note)}</p>
                                  <p className="mt-1 text-xs text-ink-muted">{formatDateTime(history.createdAt)} · {history.changedByName}</p>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                        <div className="space-y-5 lg:col-span-2">
                          <div>
                            <h3 className="text-sm font-semibold text-ink">Status KPR</h3>
                            <p className="mt-1 text-sm capitalize text-ink-soft">{app.bankApprovalStatus.replace(/_/g, ' ').toLowerCase()}{app.bankName ? ` · ${app.bankName}` : ''}</p>
                          </div>
                          {appSurveys.length > 0 && (
                            <div>
                              <h3 className="text-sm font-semibold text-ink">Jadwal survei</h3>
                              <ul className="mt-2 space-y-1.5">
                                {appSurveys.map((survey) => (
                                  <li key={survey.id} className="text-sm text-ink-soft">
                                    <span className="tabular-nums">{formatDateTime(survey.scheduledAt)}</span> — {survey.locationNote}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <ApplicationCancellationButton application={app} mode="consumer" onReload={loadData} onNotify={addToast} />
                        </div>
                      </div>
                    </Card>
                  );
                })
              )}
            </div>
          )}

          {/* ============================================================ Notifikasi */}
          {section === 'notifikasi' && (
            <div className="space-y-6">
              <PageHeader title="Notifikasi" actions={<Button variant="secondary" size="sm" onClick={handleMarkNotificationsRead} disabled={!data.notifications.some((n) => !n.isRead)}>Tandai semua dibaca</Button>} />
              {data.notifications.length === 0 ? (
                <EmptyState icon={Bell} title="Tidak ada notifikasi" description="Pembaruan pengajuan dan dokumen akan tampil di sini." />
              ) : (
                <Card padded={false}>
                  <ul className="divide-y divide-line">
                    {data.notifications.map((notification) => (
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

          {section === 'chat' && (
            <div className="space-y-6">
              <PageHeader title="Chat marketing" description="Konsultasi langsung dengan Marketing PJ Anda." />
              <ChatPanel rolePerspective="KONSUMEN" />
            </div>
          )}
        </>
      )}
    </DashboardLayout>
  );
}
