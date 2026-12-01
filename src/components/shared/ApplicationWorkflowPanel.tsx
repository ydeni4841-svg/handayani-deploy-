import React, { useMemo, useState } from 'react';
import { CalendarCheck, CalendarClock, CheckCircle2, FilePlus2, FileText, KeyRound, Landmark, ShieldCheck, Trash2 } from 'lucide-react';
import { APPLICATION_STAGE_LABELS, DOCUMENT_CATEGORY_LABELS, formatRupiah, getRequiredCustomerDocumentCategories, downPaymentBlockReason, DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE } from '../../shared/domain';
import { Alert, Badge, Button, Card, Field, Input, Modal, NumberInput, SectionHeader, Select, Textarea, cn, controlClass } from '../ui/primitives';
import { EmptyState } from '../ui/SharedUI';
import { ApplicationCancellationButton } from './ApplicationCancellationButton';
import { useDocumentViewer } from './DocumentViewer';
import { DocumentChecklist, DocumentFileField, type DocumentUpload } from './DocumentChecklist';
import { nikError, normalizePhoneStrict } from '../../shared/identityNumbers';
import type {
  Application,
  ApplicationStage,
  Customer,
  DocumentCategory,
  DocumentRecord,
  Employee,
  HouseType,
  HouseUnit,
  NotificationItem,
  Project,
  Survey,
} from '../../shared/types';

type WorkflowMode = 'marketing' | 'admin';
type UploadData = DocumentUpload;
type StageDetails = {
  bankName: string;
  note: string;
  sp3kDate: string;
  sp3kNote: string;
  akadDate: string;
  akadNote: string;
};

interface ApplicationWorkflowPanelProps {
  mode: WorkflowMode;
  applications: Application[];
  customers: Customer[];
  documents: DocumentRecord[];
  surveys: Survey[];
  notifications: NotificationItem[];
  projects: Project[];
  houseTypes: HouseType[];
  houseUnits: HouseUnit[];
  /** Dipakai untuk menampilkan nama Marketing PJ sebagai verifikator dokumen. */
  employees?: Employee[];
  onReload: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  customerFilterId?: string;
  allowCreateApplication?: boolean;
}

/** Kotak aksi per tahap: judul + isi + tombol, nada warna mengikuti jenis keputusan. */
function ActionBox({ tone = 'neutral', title, description, children }: { tone?: 'neutral' | 'warning' | 'info'; title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className={cn(
      'space-y-4 rounded-xl border p-4 sm:p-5',
      tone === 'warning' ? 'border-warning/25 bg-warning-soft/60' : tone === 'info' ? 'border-brand/15 bg-brand-soft/60' : 'border-line bg-canvas/60'
    )}>
      <div>
        <p className="text-sm font-semibold text-ink">{title}</p>
        {description && <p className="mt-0.5 text-xs text-ink-muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}

export function ApplicationWorkflowPanel({
  mode,
  applications,
  customers,
  documents,
  surveys,
  notifications,
  projects,
  houseTypes,
  houseUnits,
  employees = [],
  onReload,
  onNotify,
  customerFilterId,
  allowCreateApplication = true,
}: ApplicationWorkflowPanelProps) {
  const [busy, setBusy] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [houseTypeId, setHouseTypeId] = useState('');
  const [houseUnitId, setHouseUnitId] = useState('');
  const [initialFiles, setInitialFiles] = useState<{ KTP: UploadData | null; KK: UploadData | null }>({
    KTP: null,
    KK: null,
  });
  const [recommendations, setRecommendations] = useState<Record<string, { scheduledAt: string; locationNote: string; note: string }>>({});
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [slikReasons, setSlikReasons] = useState<Record<string, string>>({});
  const [documentReasons, setDocumentReasons] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [stageDetails, setStageDetails] = useState<Record<string, StageDetails>>({});
  /** DP + bukti DP per pengajuan (form "Pengajuan KPR ke bank"). */
  const [downPayments, setDownPayments] = useState<Record<string, { amount: number; proof: UploadData | null }>>({});
  const { openDocument, viewer: documentViewer } = useDocumentViewer();

  const endpoint = mode === 'marketing' ? '/api/pegawai' : '/api/admin';
  const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  /** Alasan SP3K terkunci karena DP belum dikonfirmasi manajemen keuangan (server tetap memeriksa ulang). */
  const dpBlock = (application: Application) =>
    application.downPaymentStatus ? downPaymentBlockReason(application.downPaymentStatus) : null;
  const ownedCustomers = useMemo(
    () => customers.filter((customer) => !customer.deletedAt && (!customerFilterId || customer.id === customerFilterId)),
    [customers, customerFilterId]
  );
  const visibleApplications = customerFilterId
    ? applications.filter((application) => application.customerId === customerFilterId)
    : applications;
  const visibleSurveys = customerFilterId
    ? surveys.filter((survey) => survey.customerId === customerFilterId)
    : surveys;
  // Bila panel dibuka dari detail konsumen (Manajemen Konsumen), konsumen otomatis terpilih.
  const effectiveCustomerId = customerFilterId || customerId;
  const selectedCustomer = ownedCustomers.find((customer) => customer.id === effectiveCustomerId);
  const selectedHouseTypes = houseTypes.filter((houseType) => houseType.projectId === projectId);
  const selectedHouseUnits = houseUnits.filter(
    (unit) => unit.houseTypeId === houseTypeId && unit.status === 'TERSEDIA'
  );

  const send = async (
    url: string,
    method: 'POST' | 'PUT',
    body: Record<string, unknown>,
    successMessage: string
  ): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) {
        onNotify('error', result.error || 'Tindakan tidak dapat diproses.');
        return false;
      }
      onNotify('success', successMessage);
      await onReload();
      return true;
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Gagal terhubung ke server.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleCreateApplication = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedCustomer || !projectId || !houseTypeId || !initialFiles.KTP || !initialFiles.KK) {
      onNotify('error', 'Pilih konsumen, proyek, tipe rumah, lalu lampirkan KTP dan KK.');
      return;
    }
    if (
      nikError(selectedCustomer.nik.trim())
      || selectedCustomer.address.trim().length < 5
      || selectedCustomer.occupation.trim().length < 2
      || !normalizePhoneStrict(selectedCustomer.phone).ok
      || !selectedCustomer.email.includes('@')
    ) {
      onNotify('error', 'Lengkapi NIK, alamat, pekerjaan, nomor telepon, dan email konsumen sebelum membuat pengajuan.');
      return;
    }
    const created = await send(
      `${endpoint}/applications`,
      'POST',
      {
        customerId: selectedCustomer.id,
        projectId,
        houseTypeId,
        houseUnitId,
        applicantName: selectedCustomer.name,
        nik: selectedCustomer.nik,
        applicantPhone: selectedCustomer.phone,
        applicantEmail: selectedCustomer.email,
        address: selectedCustomer.address,
        occupation: selectedCustomer.occupation,
        monthlyIncome: selectedCustomer.monthlyIncome,
        familyInfo: selectedCustomer.familyInfo,
        additionalNotes: `Pengajuan dibuat oleh ${mode === 'marketing' ? 'Marketing PJ' : 'Admin'}.`,
        initialDocuments: { KTP: initialFiles.KTP, KK: initialFiles.KK },
      },
      'Pengajuan dibuat dan langsung masuk ke tahap Menunggu SLIK OJK.'
    );
    if (created) {
      setInitialFiles({ KTP: null, KK: null });
      setHouseUnitId('');
    }
  };

  const handleSurveyResponse = async (
    survey: Survey,
    action: 'SETUJUI' | 'REKOMENDASI'
  ) => {
    const recommendation = recommendations[survey.id];
    if (action === 'REKOMENDASI' && (!recommendation?.scheduledAt || !recommendation.locationNote.trim())) {
      onNotify('error', 'Isi tanggal, waktu, dan tempat rekomendasi terlebih dahulu.');
      return;
    }
    if (action === 'REKOMENDASI' && new Date(recommendation!.scheduledAt).getTime() <= Date.now()) {
      onNotify('error', 'Jadwal rekomendasi harus berada di masa mendatang.');
      return;
    }
    await send(
      `${endpoint}/surveys/${survey.id}/respond`,
      'PUT',
      action === 'SETUJUI'
        ? { action }
        : {
            action,
            recommendedAt: new Date(recommendation!.scheduledAt).toISOString(),
            recommendedLocationNote: recommendation!.locationNote,
            recommendationNote: recommendation!.note,
          },
      action === 'SETUJUI' ? 'Jadwal survei disetujui.' : 'Rekomendasi jadwal dikirim ke konsumen.'
    );
  };

  const handleApplicationReview = async (application: Application, decision: 'SETUJUI' | 'TOLAK') => {
    const reason = reviewReasons[application.id]?.trim() || '';
    if (decision === 'TOLAK' && reason.length < 5) {
      onNotify('error', 'Tuliskan alasan penolakan minimal 5 karakter.');
      return;
    }
    await send(
      `${endpoint}/applications/${application.id}/review`,
      'PUT',
      { decision, reason },
      decision === 'SETUJUI' ? 'Pengajuan disetujui dan masuk ke tahap SLIK OJK.' : 'Pengajuan ditolak dan alasan dikirim ke konsumen.'
    );
  };

  const handleSlik = async (application: Application, passed: boolean) => {
    const reason = slikReasons[application.id]?.trim() || '';
    if (!passed && reason.length < 5) {
      onNotify('error', 'Tuliskan keterangan SLIK yang boleh dilihat konsumen (minimal 5 karakter).');
      return;
    }
    await send(
      `${endpoint}/applications/${application.id}/slik`,
      'PUT',
      { passed, note: reason },
      passed ? 'Konsumen lolos SLIK OJK; dokumen persyaratan kini dapat dilengkapi.' : 'Hasil SLIK OJK dicatat tidak lolos.'
    );
  };

  const handleDocumentUpload = (
    application: Application,
    category: DocumentCategory,
    upload: DocumentUpload,
    description?: string
  ) => send(
    `/api/workflow/applications/${application.id}/documents`,
    'POST',
    { category, ...upload, ...(description ? { description } : {}) },
    `${DOCUMENT_CATEGORY_LABELS[category]} diunggah dan langsung dinyatakan diterima.`
  );

  const handleVerifyDocument = async (
    document: DocumentRecord,
    status: 'TERVERIFIKASI' | 'PERLU_REVISI'
  ) => {
    const reviewNote = documentReasons[document.id]?.trim() || '';
    if (status === 'PERLU_REVISI' && reviewNote.length < 5) {
      onNotify('error', 'Tuliskan keterangan penolakan minimal 5 karakter.');
      return;
    }
    await send(
      `/api/admin/documents/${document.id}/verify`,
      'PUT',
      { status, reviewNote },
      status === 'TERVERIFIKASI' ? 'Berkas diterima dan dikunci.' : 'Berkas ditolak; keterangan dikirim ke konsumen.'
    );
  };

  const handleDeleteDocument = async () => {
    if (!deleteTarget) return;
    const reason = deleteReason.trim();
    if (reason.length < 5) {
      setDeleteError('Alasan wajib diisi minimal 5 karakter.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/documents/${deleteTarget.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reason }),
      });
      const result = await response.json();
      if (!response.ok) {
        setDeleteError(result.error || 'Dokumen gagal dihapus.');
        return;
      }
      onNotify('success', `Berkas ${deleteTarget.originalName} berhasil dihapus.`);
      setDeleteTarget(null);
      setDeleteReason('');
      setDeleteError('');
      await onReload();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async (
    application: Application,
    stage: ApplicationStage,
    bankApprovalStatus?: Application['bankApprovalStatus'],
    details: Partial<StageDetails> = {},
    extra: Record<string, unknown> = {},
    successMessage?: string
  ) => {
    // Kirim hanya field yang terisi: string kosong (mis. sp3kDate/akadDate yang belum diisi)
    // sebelumnya ikut terkirim dan ditolak server sebagai tanggal tidak valid.
    const payload: Record<string, unknown> = { stage, ...extra };
    if (bankApprovalStatus) payload.bankApprovalStatus = bankApprovalStatus;
    for (const [key, value] of Object.entries(details)) {
      if (typeof value === 'string' && value.trim()) payload[key] = value.trim();
    }
    return send(
      `/api/admin/applications/${application.id}/stage`,
      'PUT',
      payload,
      successMessage || `Progres pengajuan diperbarui ke ${stage.replace(/_/g, ' ')}.`
    );
  };

  const handleStartBankAnalysis = async (application: Application, details: StageDetails) => {
    const dp = downPayments[application.id];
    if (!dp || dp.amount <= 0 || !dp.proof) {
      onNotify('error', 'DP dan bukti DP wajib diisi.');
      return;
    }
    const ok = await handleAdvance(
      application, 'ANALISIS_BANK', 'DALAM_PROSES', details,
      { downPayment: { amount: dp.amount, proof: dp.proof } },
      mode === 'marketing'
        ? 'Analisis bank dimulai. DP tercatat dan menunggu verifikasi Admin.'
        : 'Analisis bank dimulai. DP tercatat di pemasukan dan sisa harga masuk piutang.'
    );
    if (ok) setDownPayments((previous) => { const next = { ...previous }; delete next[application.id]; return next; });
  };

  const handleSubmitDocuments = async (application: Application) => {
    await send(
      `/api/workflow/applications/${application.id}/submit-documents`,
      'POST',
      {},
      'Dokumen lengkap berhasil disubmit ke tahap pengajuan KPR ke bank.'
    );
  };

  const handleMarkDocument = async (document: DocumentRecord, status: 'TERVERIFIKASI' | 'PERLU_REVISI') => {
    await handleVerifyDocument(document, status);
  };

  /**
   * Nama pegawai yang memverifikasi dokumen.
   * Bila dokumen diunggah oleh pegawai (bukan konsumen), verifikator otomatis Marketing PJ pengajuan.
   */
  const verifierNameFor = (document: DocumentRecord, application: Application): string => {
    const customer = customers.find((entry) => entry.id === application.customerId);
    const marketingPj = employees.find((employee) => employee.id === application.employeeId);
    const uploader = employees.find((employee) => employee.userId === document.uploadedByUserId);
    const uploadedByStaff = Boolean(uploader)
      || (Boolean(customer?.userId) && document.uploadedByUserId !== customer?.userId);
    if (uploadedByStaff && uploader && uploader.id === application.employeeId) return uploader.name;
    if (document.verifiedByName) return document.verifiedByName;
    if (document.status === 'TERVERIFIKASI' || uploadedByStaff) {
      const verifier = employees.find((employee) => employee.userId === document.verifiedByUserId);
      if (verifier) return verifier.name;
      if (marketingPj) return `${marketingPj.name} (Marketing PJ)`;
    }
    return document.status === 'TERVERIFIKASI' ? 'Pegawai' : '-';
  };

  const requiredDocumentsFor = (application: Application) => {
    const customer = customers.find((entry) => entry.id === application.customerId);
    return customer
      ? getRequiredCustomerDocumentCategories(customer.employmentType, customer.maritalStatus)
      : ['KTP', 'KK'] as DocumentCategory[];
  };

  const emptyDetails = (application: Application): StageDetails => ({ bankName: application.bankName || '', note: '', sp3kDate: '', sp3kNote: '', akadDate: '', akadNote: '' });
  const setDetail = (application: Application, details: StageDetails, patch: Partial<StageDetails>) =>
    setStageDetails((previous) => ({ ...previous, [application.id]: { ...details, ...patch } }));
  const formatDay = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  const formatMoment = (value: string) => new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="space-y-6">
      {documentViewer}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => { if (!busy) { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); } }}
        title="Hapus berkas ini?"
        description={deleteTarget ? `${deleteTarget.originalName} · ${DOCUMENT_CATEGORY_LABELS[deleteTarget.category] || deleteTarget.category}` : undefined}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>Batal</Button>
            <Button variant="danger" icon={Trash2} loading={busy} disabled={deleteReason.trim().length < 5} onClick={() => void handleDeleteDocument()}>Hapus berkas</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Alert tone="warning">Konsumen dan Marketing PJ akan menerima notifikasi beserta alasannya.</Alert>
          <Field label="Alasan menghapus" htmlFor="delete-document-reason" required error={deleteError || null} hint="Minimal 5 karakter.">
            <Textarea
              id="delete-document-reason"
              autoFocus
              rows={3}
              maxLength={500}
              value={deleteReason}
              invalid={Boolean(deleteError)}
              onChange={(event) => { setDeleteReason(event.target.value); setDeleteError(''); }}
              aria-label="Alasan menghapus dokumen"
            />
          </Field>
        </div>
      </Modal>

      {notifications.length > 0 && !customerFilterId && (
        <Card>
          <SectionHeader title="Notifikasi proses terbaru" />
          <ul className="mt-3 divide-y divide-line">
            {notifications.slice(0, 5).map((notification) => (
              <li key={notification.id} className="py-2.5">
                <p className="text-sm font-medium text-ink">{notification.title}</p>
                <p className="text-xs text-ink-muted">{notification.message}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* ------------------------------------------------------------ Pengajuan & progres KPR */}
      <section className="space-y-4" aria-labelledby="awp-applications">
        <h2 id="awp-applications" className="text-section-title">Pengajuan & progres KPR</h2>
        {visibleApplications.length === 0 && !allowCreateApplication && (
          <EmptyState icon={FileText} title="Belum ada pengajuan rumah" description="Pengajuan konsumen akan tampil di sini." compact />
        )}
        {visibleApplications.map((application) => {
          const customer = customers.find((entry) => entry.id === application.customerId);
          const requiredCategories = requiredDocumentsFor(application);
          const reviewPending = application.stage === 'PENGAJUAN_DITERIMA' && application.submissionSource === 'KONSUMEN';
          const houseType = houseTypes.find((entry) => entry.id === application.houseTypeId);
          const unit = houseUnits.find((entry) => entry.id === application.houseUnitId);
          const closedBad = ['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'DIBATALKAN'].includes(application.stage);
          const details = stageDetails[application.id] || emptyDetails(application);
          return (
            <Card key={application.id} as="article" padded={false}>
              <header className="flex flex-col gap-3 border-b border-line p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-mono text-sm font-semibold text-ink">{application.applicationNumber}</h3>
                    <Badge tone={closedBad ? 'danger' : application.stage === 'SERAH_TERIMA' ? 'success' : 'info'}>{APPLICATION_STAGE_LABELS[application.stage]}</Badge>
                    {application.bankApprovalStatus !== 'BELUM_DIAJUKAN' && (
                      <Badge tone={application.bankApprovalStatus === 'DISETUJUI' ? 'success' : application.bankApprovalStatus === 'DITOLAK' ? 'danger' : 'warning'} icon={false}>
                        Bank: {application.bankApprovalStatus.replace(/_/g, ' ').toLowerCase()}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm text-ink-soft">
                    {application.applicantName}{houseType ? ` · ${houseType.name}` : ''}{unit ? ` · ${/^blok/i.test(unit.blockCode) ? unit.blockCode : `Blok ${unit.blockCode}`}` : ''}{application.bankName ? ` · ${application.bankName}` : ''}
                  </p>
                  {application.reviewNote && <p className="mt-1 text-sm text-danger">Catatan: {application.reviewNote}</p>}
                </div>
                <ApplicationCancellationButton application={application} mode={mode} onReload={onReload} onNotify={onNotify} />
              </header>

              <div className="space-y-5 p-5 sm:p-6">
                {reviewPending && (
                  <ActionBox tone="warning" title="Tinjau pengajuan konsumen" description="Setujui untuk lanjut ke pemeriksaan SLIK OJK, atau tolak dengan alasan yang akan dikirim ke konsumen.">
                    <Field label="Alasan penolakan" htmlFor={`review-${application.id}`} hint="Wajib diisi bila ditolak (min. 5 karakter).">
                      <Textarea id={`review-${application.id}`} rows={2} maxLength={500} value={reviewReasons[application.id] || ''} onChange={(event) => setReviewReasons((previous) => ({ ...previous, [application.id]: event.target.value }))} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button icon={CheckCircle2} disabled={busy} onClick={() => void handleApplicationReview(application, 'SETUJUI')}>Setujui</Button>
                      <Button variant="danger" disabled={busy || (reviewReasons[application.id] || '').trim().length < 5} onClick={() => void handleApplicationReview(application, 'TOLAK')}>Tolak</Button>
                    </div>
                  </ActionBox>
                )}

                {application.stage === 'MENUNGGU_SLIK_OJK' && (
                  <ActionBox tone="info" title="Hasil pemeriksaan SLIK OJK" description="Keterangan dapat dilihat konsumen. Tulis hanya informasi yang aman ditampilkan.">
                    <Field label="Keterangan hasil" htmlFor={`slik-${application.id}`} hint="Wajib diisi bila tidak lolos (min. 5 karakter).">
                      <Textarea id={`slik-${application.id}`} rows={2} maxLength={500} value={slikReasons[application.id] || ''} onChange={(event) => setSlikReasons((previous) => ({ ...previous, [application.id]: event.target.value }))} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button icon={ShieldCheck} disabled={busy} onClick={() => void handleSlik(application, true)}>Lolos SLIK OJK</Button>
                      <Button variant="danger" disabled={busy || (slikReasons[application.id] || '').trim().length < 5} onClick={() => void handleSlik(application, false)}>Tidak lolos</Button>
                    </div>
                  </ActionBox>
                )}
                {application.stage === 'SLIK_TIDAK_LOLOS' && application.slikOutcomeNote && (
                  <Alert tone="danger" title="Keterangan SLIK">{application.slikOutcomeNote}</Alert>
                )}

                {application.stage === 'PENGAJUAN_KE_BANK' && (() => {
                  const housePrice = houseType?.price ?? 0;
                  const dp = downPayments[application.id] || { amount: 0, proof: null };
                  const setDp = (patch: Partial<{ amount: number; proof: UploadData | null }>) =>
                    setDownPayments((previous) => ({ ...previous, [application.id]: { ...dp, ...patch } }));
                  const dpError = housePrice <= 0
                    ? 'Harga tipe rumah belum diisi; lengkapi di menu Produk.'
                    : dp.amount > housePrice ? 'DP tidak boleh melebihi harga rumah.' : null;
                  const receivable = Math.max(0, housePrice - dp.amount);
                  const ready = Boolean(details.bankName.trim()) && dp.amount > 0 && Boolean(dp.proof) && !dpError;
                  return (
                    <ActionBox title="Pengajuan KPR ke bank" description="Isi bank tujuan, DP, dan bukti DP, lalu tandai bahwa berkas sedang dianalisis bank.">
                      <div className="grid gap-4 md:grid-cols-2">
                        <Field label="Nama bank" htmlFor={`bank-${application.id}`} required>
                          <Input id={`bank-${application.id}`} value={details.bankName} maxLength={120} onChange={(event) => setDetail(application, details, { bankName: event.target.value })} />
                        </Field>
                        <Field label="Catatan" htmlFor={`bank-note-${application.id}`}>
                          <Textarea id={`bank-note-${application.id}`} rows={2} maxLength={500} value={details.note} onChange={(event) => setDetail(application, details, { note: event.target.value })} />
                        </Field>
                        <Field
                          label="DP (Rp)"
                          htmlFor={`dp-${application.id}`}
                          required
                          error={dp.amount > 0 ? dpError : housePrice <= 0 ? dpError : null}
                          hint={`Harga rumah ${formatRupiah(housePrice)}${dp.amount > 0 ? ` · DP ${formatRupiah(dp.amount)}` : ''}`}
                        >
                          <NumberInput
                            id={`dp-${application.id}`}
                            min={1}
                            step={1}
                            inputMode="numeric"
                            emptyWhenZero
                            className="tabular-nums"
                            value={dp.amount}
                            invalid={Boolean(dp.amount > 0 && dpError)}
                            onValueChange={(value) => setDp({ amount: Math.max(0, value) })}
                          />
                        </Field>
                        <DocumentFileField
                          id={`dp-proof-${application.id}`}
                          label="Bukti DP"
                          required
                          maxBytes={5 * 1024 * 1024}
                          value={dp.proof}
                          onChange={(upload) => setDp({ proof: upload })}
                          onError={(message) => onNotify('error', message)}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
                        <span className="text-ink-muted">Masuk piutang (harga rumah − DP)</span>
                        <span className="font-semibold tabular-nums text-ink">{formatRupiah(receivable)}</span>
                      </div>
                      {mode === 'marketing' && (
                        <p className="text-xs text-ink-muted">DP dari Marketing tercatat sebagai pemasukan berstatus menunggu dan baru mengurangi piutang setelah diverifikasi Admin.</p>
                      )}
                      <Button icon={Landmark} disabled={busy || !ready} onClick={() => void handleStartBankAnalysis(application, details)}>Mulai analisis bank</Button>
                    </ActionBox>
                  );
                })()}
                {application.stage === 'ANALISIS_BANK' && (
                  <ActionBox title={`Analisis bank${application.bankName ? ` · ${application.bankName}` : ''}`}>
                    <Field label="Catatan analisis" htmlFor={`analysis-${application.id}`}>
                      <Textarea id={`analysis-${application.id}`} rows={2} maxLength={500} value={details.note} onChange={(event) => setDetail(application, details, { note: event.target.value })} />
                    </Field>
                    <Button disabled={busy} onClick={() => void handleAdvance(application, 'MENUNGGU_PERSETUJUAN', 'DALAM_PROSES', details)}>Lanjut ke menunggu persetujuan</Button>
                  </ActionBox>
                )}
                {application.stage === 'MENUNGGU_PERSETUJUAN' && (
                  <ActionBox tone="warning" title={`Menunggu keputusan ${application.bankName || 'bank'}`} description="Bila disetujui, isi tanggal SP3K. Bila ditolak, catatan wajib diisi.">
                    {dpBlock(application) && (
                      <Alert tone="danger" title={DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE}>
                        {capitalize(dpBlock(application)!.replace(/^DP belum dikonfirmasi manajemen keuangan[.:]\s*/, ''))}
                        {mode === 'marketing' ? ' Hubungi Admin/manajemen keuangan untuk mengonfirmasi DP.' : ''}
                      </Alert>
                    )}
                    <div className="grid gap-4 md:grid-cols-3">
                      <Field label="Tanggal SP3K" htmlFor={`sp3k-${application.id}`}>
                        <Input id={`sp3k-${application.id}`} type="date" value={details.sp3kDate} onChange={(event) => setDetail(application, details, { sp3kDate: event.target.value })} />
                      </Field>
                      <Field label="Catatan SP3K" htmlFor={`sp3k-note-${application.id}`}>
                        <Textarea id={`sp3k-note-${application.id}`} rows={2} maxLength={500} value={details.sp3kNote} onChange={(event) => setDetail(application, details, { sp3kNote: event.target.value })} />
                      </Field>
                      <Field label="Catatan penolakan bank" htmlFor={`bank-reject-${application.id}`}>
                        <Textarea id={`bank-reject-${application.id}`} rows={2} maxLength={500} value={details.note} onChange={(event) => setDetail(application, details, { note: event.target.value })} />
                      </Field>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button icon={CheckCircle2} disabled={busy || !details.sp3kDate || Boolean(dpBlock(application))} title={dpBlock(application) ? DOWN_PAYMENT_NOT_CONFIRMED_MESSAGE : undefined} onClick={() => void handleAdvance(application, 'SP3K', 'DISETUJUI', details)}>Bank menyetujui · terbitkan SP3K</Button>
                      <Button variant="secondary" disabled={busy || !details.note.trim()} onClick={() => void handleAdvance(application, 'MENUNGGU_PERSETUJUAN', 'DITOLAK', { ...details, note: details.note })}>Catat penolakan bank</Button>
                    </div>
                  </ActionBox>
                )}
                {application.stage === 'SP3K' && (
                  <ActionBox title={`SP3K${application.sp3kDate ? ` · ${formatDay(application.sp3kDate)}` : ''}`} description={application.sp3kNote || undefined}>
                    <div className="grid gap-4 md:grid-cols-2">
                      <Field label="Tanggal akad" htmlFor={`akad-${application.id}`} required>
                        <Input id={`akad-${application.id}`} type="date" value={details.akadDate} onChange={(event) => setDetail(application, details, { akadDate: event.target.value })} />
                      </Field>
                      <Field label="Catatan akad" htmlFor={`akad-note-${application.id}`}>
                        <Textarea id={`akad-note-${application.id}`} rows={2} maxLength={500} value={details.akadNote} onChange={(event) => setDetail(application, details, { akadNote: event.target.value })} />
                      </Field>
                    </div>
                    <Button icon={CalendarCheck} disabled={busy || !details.akadDate} onClick={() => void handleAdvance(application, 'AKAD', 'DISETUJUI', details)}>Catat jadwal akad</Button>
                  </ActionBox>
                )}
                {application.stage === 'AKAD' && (
                  <ActionBox title={`Akad${application.akadDate ? ` · ${formatDay(application.akadDate)}` : ''}`} description={application.akadNote || undefined}>
                    <p className="text-xs text-ink-muted">
                      Serah terima menandai pembayaran <strong className="text-ink">lunas</strong>: sisa piutang otomatis dicatat sebagai pemasukan
                      (Pelunasan Serah Terima), penjualan selesai, dan unit menjadi terjual.
                    </p>
                    <Button icon={KeyRound} disabled={busy} onClick={() => void handleAdvance(application, 'SERAH_TERIMA', 'DISETUJUI', {}, {}, 'Serah terima tercatat. Pembayaran lunas — sisa piutang masuk pemasukan dan unit terjual.')}>Catat serah terima rumah</Button>
                  </ActionBox>
                )}

                {(!closedBad || documents.some((document) => document.applicationId === application.id)) && (
                <DocumentChecklist
                  application={application}
                  requiredCategories={requiredCategories}
                  documents={documents}
                  customerUserId={customer?.userId}
                  customerName={customer?.name}
                  viewer={mode}
                  busy={busy}
                  onUpload={(category, upload, description) => handleDocumentUpload(application, category, upload, description)}
                  onView={(document) => openDocument({ url: `/api/documents/${document.id}/file`, fileName: document.originalName, mimeType: document.mimeType, title: DOCUMENT_CATEGORY_LABELS[document.category] })}
                  onSubmitDocuments={() => handleSubmitDocuments(application)}
                  verifierName={(document) => verifierNameFor(document, application)}
                  allowDownload
                  onDownloadError={(message) => onNotify('error', message)}
                  renderReview={(document) => (
                    <>
                      {document.status !== 'TERVERIFIKASI' && (application.submissionSource === 'KONSUMEN' || (Boolean(customer?.userId) && document.uploadedByUserId === customer?.userId)) && (
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            aria-label={`Alasan penolakan ${DOCUMENT_CATEGORY_LABELS[document.category]}`}
                            placeholder="Keterangan bila ditolak (min. 5 karakter)"
                            value={documentReasons[document.id] || ''}
                            onChange={(event) => setDocumentReasons((previous) => ({ ...previous, [document.id]: event.target.value }))}
                            className={controlClass(false, 'h-8 sm:min-w-56 sm:flex-1')}
                          />
                          <div className="flex gap-2">
                            <Button size="sm" disabled={busy} onClick={() => void handleMarkDocument(document, 'TERVERIFIKASI')}>Terima</Button>
                            <Button size="sm" variant="danger" disabled={busy || (documentReasons[document.id] || '').trim().length < 5} onClick={() => void handleMarkDocument(document, 'PERLU_REVISI')}>Tolak</Button>
                          </div>
                        </div>
                      )}
                      {mode === 'admin' && application.stage === 'SLIK_LOLOS' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Trash2}
                          disabled={busy}
                          onClick={() => { setDeleteTarget(document); setDeleteReason(''); setDeleteError(''); }}
                          aria-label={`Hapus dokumen ${document.originalName}`}
                        >
                          Hapus dokumen
                        </Button>
                      )}
                    </>
                  )}
                />
                )}
                {closedBad && !documents.some((document) => document.applicationId === application.id) && (
                  <p className="text-sm text-ink-muted">Pengajuan sudah ditutup tanpa dokumen persyaratan.</p>
                )}
              </div>
            </Card>
          );
        })}
      </section>

      {/* ------------------------------------------------------------ Buat pengajuan */}
      {allowCreateApplication && (
        <Card>
          <SectionHeader
            title="Buat pengajuan atas nama konsumen"
            description={`Pengajuan oleh ${mode === 'marketing' ? 'Marketing PJ' : 'Admin'} langsung masuk ke tahap Menunggu SLIK OJK. KTP dan KK langsung ditandai diterima.`}
          />
          <form onSubmit={handleCreateApplication} className="mt-5 space-y-4">
            {customerFilterId && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Nama konsumen" htmlFor={`wf-name-${customerFilterId}`}>
                  <Input id={`wf-name-${customerFilterId}`} readOnly value={selectedCustomer?.name || ''} />
                </Field>
                <Field label="NIK" htmlFor={`wf-nik-${customerFilterId}`} error={selectedCustomer && nikError(selectedCustomer.nik.trim()) ? 'NIK di profil konsumen belum 16 angka.' : null}>
                  <Input id={`wf-nik-${customerFilterId}`} readOnly value={selectedCustomer?.nik || ''} placeholder="NIK belum diisi" />
                </Field>
              </div>
            )}
            <div className={cn('grid gap-4', customerFilterId ? 'md:grid-cols-3' : 'md:grid-cols-2 xl:grid-cols-4')}>
              {!customerFilterId && (
                <Field label="Konsumen" htmlFor="wf-customer" required>
                  <Select id="wf-customer" required value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                    <option value="">Pilih konsumen{mode === 'marketing' ? ' binaan' : ''}</option>
                    {ownedCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
                  </Select>
                </Field>
              )}
              <Field label="Proyek" htmlFor={`wf-project-${customerFilterId || 'all'}`} required>
                <Select id={`wf-project-${customerFilterId || 'all'}`} required value={projectId} onChange={(event) => { setProjectId(event.target.value); setHouseTypeId(''); setHouseUnitId(''); }}>
                  <option value="">Pilih proyek</option>
                  {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </Select>
              </Field>
              <Field label="Tipe rumah" htmlFor={`wf-type-${customerFilterId || 'all'}`} required>
                <Select id={`wf-type-${customerFilterId || 'all'}`} required disabled={!projectId} value={houseTypeId} onChange={(event) => { setHouseTypeId(event.target.value); setHouseUnitId(''); }}>
                  <option value="">{projectId ? 'Pilih tipe rumah' : 'Pilih proyek dulu'}</option>
                  {selectedHouseTypes.map((houseType) => <option key={houseType.id} value={houseType.id}>{houseType.name}</option>)}
                </Select>
              </Field>
              <Field label="Unit" htmlFor={`wf-unit-${customerFilterId || 'all'}`} hint={houseTypeId && selectedHouseUnits.length === 0 ? 'Tidak ada unit tersedia.' : 'Opsional.'}>
                <Select id={`wf-unit-${customerFilterId || 'all'}`} disabled={!houseTypeId} value={houseUnitId} onChange={(event) => setHouseUnitId(event.target.value)}>
                  <option value="">Pilih unit kemudian</option>
                  {selectedHouseUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.blockCode}</option>)}
                </Select>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <DocumentFileField id={`wf-ktp-${customerFilterId || 'all'}`} label="KTP" required autoName={{ category: 'KTP', customerName: selectedCustomer?.name || '' }} value={initialFiles.KTP} onChange={(upload) => setInitialFiles((previous) => ({ ...previous, KTP: upload }))} onError={(message) => onNotify('error', message)} />
              <DocumentFileField id={`wf-kk-${customerFilterId || 'all'}`} label="Kartu Keluarga" required autoName={{ category: 'KK', customerName: selectedCustomer?.name || '' }} value={initialFiles.KK} onChange={(upload) => setInitialFiles((previous) => ({ ...previous, KK: upload }))} onError={(message) => onNotify('error', message)} />
            </div>
            <div className="flex justify-end">
              <Button type="submit" icon={FilePlus2} loading={busy} disabled={!selectedCustomer || !projectId || !houseTypeId || !initialFiles.KTP || !initialFiles.KK}>Buat pengajuan & mulai SLIK</Button>
            </div>
          </form>
        </Card>
      )}

      {/* ------------------------------------------------------------ Jadwal survei */}
      <section className="space-y-4" aria-labelledby="awp-surveys">
        <h2 id="awp-surveys" className="text-section-title">Jadwal survei</h2>
        {visibleSurveys.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line-strong bg-surface p-5 text-sm text-ink-muted">Belum ada permintaan jadwal survei.</p>
        ) : visibleSurveys.map((survey) => {
          const customer = customers.find((entry) => entry.id === survey.customerId);
          const recommendation = recommendations[survey.id] || { scheduledAt: '', locationNote: '', note: '' };
          const setRecommendation = (patch: Partial<typeof recommendation>) => setRecommendations((previous) => ({ ...previous, [survey.id]: { ...recommendation, ...patch } }));
          const waiting = survey.status === 'MENUNGGU_PEGAWAI';
          return (
            <Card key={survey.id} as="article">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{customer?.name || 'Konsumen'}</p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    <CalendarClock className="mr-1 inline h-4 w-4 align-[-3px] text-ink-muted" aria-hidden="true" />
                    {formatMoment(survey.scheduledAt)} · {survey.locationNote}
                  </p>
                </div>
                <Badge tone={waiting ? 'warning' : survey.status === 'DIJADWALKAN' || survey.status === 'SELESAI' ? 'success' : survey.status === 'DIBATALKAN' ? 'danger' : 'info'}>
                  {survey.status.replace(/_/g, ' ').toLowerCase()}
                </Badge>
              </div>
              <div className="mt-3 space-y-1 text-sm">
                {survey.customerNote && <p className="text-ink-soft"><span className="text-ink-muted">Catatan konsumen:</span> {survey.customerNote}</p>}
                {survey.recommendedAt && <p className="text-warning"><span className="text-ink-muted">Rekomendasi:</span> {formatMoment(survey.recommendedAt)} · {survey.recommendedLocationNote}</p>}
                {survey.recommendationNote && <p className="text-ink-soft"><span className="text-ink-muted">Pesan rekomendasi:</span> {survey.recommendationNote}</p>}
                {survey.decisionNote && <p className="text-xs text-ink-muted">{survey.decisionNote}</p>}
              </div>
              {waiting && (
                <div className="mt-5 space-y-4 border-t border-line pt-5">
                  <div className="flex flex-wrap gap-2">
                    <Button icon={CheckCircle2} disabled={busy} onClick={() => void handleSurveyResponse(survey, 'SETUJUI')}>Setujui jadwal konsumen</Button>
                  </div>
                  <details className="group rounded-xl border border-line bg-canvas/60 p-4">
                    <summary className="cursor-pointer text-sm font-medium text-ink marker:text-ink-muted">Usulkan jadwal lain</summary>
                    <div className="mt-4 grid gap-4 md:grid-cols-2">
                      <Field label="Waktu usulan" htmlFor={`rec-time-${survey.id}`} required>
                        <Input id={`rec-time-${survey.id}`} type="datetime-local" value={recommendation.scheduledAt} onChange={(event) => setRecommendation({ scheduledAt: event.target.value })} />
                      </Field>
                      <Field label="Tempat usulan" htmlFor={`rec-place-${survey.id}`} required>
                        <Input id={`rec-place-${survey.id}`} maxLength={300} value={recommendation.locationNote} onChange={(event) => setRecommendation({ locationNote: event.target.value })} />
                      </Field>
                      <Field label="Catatan untuk konsumen" htmlFor={`rec-note-${survey.id}`} className="md:col-span-2">
                        <Textarea id={`rec-note-${survey.id}`} rows={2} maxLength={500} value={recommendation.note} onChange={(event) => setRecommendation({ note: event.target.value })} />
                      </Field>
                    </div>
                    <Button variant="secondary" className="mt-4" disabled={busy} onClick={() => void handleSurveyResponse(survey, 'REKOMENDASI')}>Kirim rekomendasi</Button>
                  </details>
                </div>
              )}
            </Card>
          );
        })}
      </section>
    </div>
  );
}
