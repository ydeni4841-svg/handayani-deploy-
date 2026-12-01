import React, { useRef, useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, Clock, Download, Eye, FileText, Lock, Paperclip, Send, Upload, X } from 'lucide-react';
import { DOCUMENT_CATEGORY_LABELS, buildDocumentFileName } from '../../shared/domain';
import { UPLOAD_ACCEPT_DOCUMENTS, prepareUploadFile } from '../../lib/fileUpload';
import { ConfirmModal } from '../ui/SharedUI';
import { Alert, Badge, Button, Input, cn, type Tone } from '../ui/primitives';
import type { Application, DocumentCategory, DocumentRecord } from '../../shared/types';

/**
 * Tampilan dokumen persyaratan yang SAMA untuk Admin, Pegawai (Marketing PJ), dan Konsumen.
 * Perbedaan per peran hanya lewat props: endpoint unggah (onUpload), tombol peninjauan (renderReview),
 * dan teks petunjuk. Tata letak berupa daftar responsif (bukan tabel lebar) agar nyaman di ponsel.
 */

export type DocumentUpload = { originalName: string; mimeType: string; base64Data: string };

interface DocumentChecklistProps {
  application: Application;
  requiredCategories: DocumentCategory[];
  /** Boleh berisi dokumen pengajuan lain; disaring berdasarkan application.id. */
  documents: DocumentRecord[];
  customerUserId?: string;
  customerName?: string;
  /** Peran yang sedang melihat — hanya memengaruhi teks petunjuk. */
  viewer: 'admin' | 'marketing' | 'consumer';
  busy: boolean;
  onUpload: (category: DocumentCategory, upload: DocumentUpload, description?: string) => Promise<boolean>;
  onView: (document: DocumentRecord) => void;
  onSubmitDocuments?: () => Promise<void>;
  /** Tombol/isian peninjauan khusus peran (Terima / Tolak / Hapus Dokumen). */
  renderReview?: (document: DocumentRecord) => ReactNode;
  verifierName?: (document: DocumentRecord) => string;
  /** Admin & Pegawai: dokumen yang sudah diverifikasi menampilkan tombol unduh. */
  allowDownload?: boolean;
  onDownloadError?: (message: string) => void;
}

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = UPLOAD_ACCEPT_DOCUMENTS;

/** Foto dari HP otomatis dikompres (atau dijadikan PDF); HEIC/jenis kosong ditangani (lihat lib/fileUpload). */
export async function readDocumentUpload(file: File, maxBytes = MAX_BYTES, options: { imagesToPdf?: boolean; label?: string } = {}): Promise<DocumentUpload> {
  const prepared = await prepareUploadFile(file, { maxBytes, allowPdf: true, label: options.label || 'Berkas', imagesToPdf: options.imagesToPdf });
  return { originalName: prepared.originalName, mimeType: prepared.mimeType, base64Data: prepared.dataUrl };
}

/** Unduh berkas dokumen (Admin/Pegawai) dengan nama otomatisnya, mis. "KTP MUHAMMAD.pdf". */
export async function downloadDocumentFile(document: Pick<DocumentRecord, 'id' | 'originalName'>): Promise<void> {
  const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}/file?download=1`, { credentials: 'include' });
  if (!response.ok) {
    let message = 'Gagal mengunduh dokumen.';
    try {
      message = (await response.json()).error || message;
    } catch {
      // respons bukan JSON
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = document.originalName || 'dokumen';
  window.document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function latestOf(documents: DocumentRecord[], category: DocumentCategory) {
  return documents
    .filter((document) => document.category === category)
    .sort((a, b) => b.revisionNumber - a.revisionNumber || b.updatedAt.localeCompare(a.updatedAt))[0];
}

type DisplayStatus = 'BELUM' | DocumentRecord['status'];

const STATUS_META: Record<DisplayStatus, { label: string; tone: Tone; icon: React.ComponentType<{ className?: string }>; iconClass: string }> = {
  BELUM: { label: 'Belum diunggah', tone: 'neutral', icon: FileText, iconClass: 'bg-canvas text-ink-muted' },
  MENUNGGU_VERIFIKASI: { label: 'Menunggu verifikasi', tone: 'warning', icon: Clock, iconClass: 'bg-warning-soft text-warning' },
  TERVERIFIKASI: { label: 'Diterima', tone: 'success', icon: CircleCheck, iconClass: 'bg-success-soft text-success' },
  PERLU_REVISI: { label: 'Perlu revisi', tone: 'danger', icon: CircleAlert, iconClass: 'bg-danger-soft text-danger' },
};

const formatDateTime = (value: string) =>
  new Date(value).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function DocumentChecklist({
  application,
  requiredCategories,
  documents,
  customerUserId,
  customerName,
  viewer,
  busy,
  onUpload,
  onView,
  onSubmitDocuments,
  renderReview,
  verifierName,
  allowDownload = false,
  onDownloadError,
}: DocumentChecklistProps) {
  const [pickedFiles, setPickedFiles] = useState<Record<string, DocumentUpload | null>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [supportDescription, setSupportDescription] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const appDocuments = documents.filter((document) => document.applicationId === application.id);
  const rows = requiredCategories.map((category) => ({ category, document: latestOf(appDocuments, category) }));
  const supportingDocuments = appDocuments.filter((document) => document.category === 'PENDUKUNG').sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const count = (status: DisplayStatus) => rows.filter((row) => (row.document?.status ?? 'BELUM') === status).length;
  const accepted = count('TERVERIFIKASI');
  const percent = requiredCategories.length ? Math.round((accepted / requiredCategories.length) * 100) : 0;
  const complete = requiredCategories.length > 0 && accepted === requiredCategories.length;

  const canUpload = application.stage === 'SLIK_LOLOS';
  const closedStages: Application['stage'][] = ['DIBATALKAN', 'PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS'];
  const lockedMessage = closedStages.includes(application.stage)
    ? 'Pengajuan tidak aktif, sehingga unggah dokumen ditutup.'
    : application.documentsSubmittedAt
      ? `Dokumen sudah disubmit pada ${formatDateTime(application.documentsSubmittedAt)}. Unggah dokumen ditutup.`
      : ['PENGAJUAN_DITERIMA', 'MENUNGGU_SLIK_OJK'].includes(application.stage)
        ? 'Unggah dokumen persyaratan dibuka setelah pengajuan Lolos SLIK OJK. KTP dan KK awal sudah tercatat.'
        : 'Unggah dokumen sudah ditutup untuk tahap pengajuan ini.';
  const uploadHint = viewer === 'consumer'
    ? 'Pilih berkas lalu klik Unggah. Berkas akan diperiksa oleh Marketing PJ atau Admin.'
    : 'Pilih berkas lalu klik Unggah. Berkas yang diunggah atas nama konsumen langsung berstatus Diterima.';

  const uploaderLabel = (document: DocumentRecord) => {
    if (customerUserId && document.uploadedByUserId === customerUserId) return customerName ? `${customerName} (konsumen)` : 'Konsumen';
    if (document.verifiedByUserId === document.uploadedByUserId && document.verifiedByName) return document.verifiedByName;
    return 'Pegawai';
  };
  const verifierLabel = (document: DocumentRecord) => {
    if (verifierName) return verifierName(document);
    if (document.status !== 'TERVERIFIKASI' && document.status !== 'PERLU_REVISI') return '-';
    return document.verifiedByName || 'Pegawai';
  };

  const pickFile = async (key: string, file: File | undefined) => {
    if (!file) return;
    try {
      const upload = await readDocumentUpload(file);
      setPickedFiles((previous) => ({ ...previous, [key]: upload }));
      setRowErrors((previous) => ({ ...previous, [key]: '' }));
    } catch (error) {
      setRowErrors((previous) => ({ ...previous, [key]: error instanceof Error ? error.message : 'Gagal membaca berkas.' }));
    }
  };

  const uploadRow = async (key: string, category: DocumentCategory) => {
    const picked = pickedFiles[key];
    if (!picked) {
      setRowErrors((previous) => ({ ...previous, [key]: 'Pilih berkas terlebih dahulu.' }));
      return;
    }
    if (category === 'PENDUKUNG' && supportDescription.trim().length < 3) {
      setRowErrors((previous) => ({ ...previous, [key]: 'Isi nama dokumen (minimal 3 karakter).' }));
      return;
    }
    setUploadingKey(key);
    try {
      const ok = await onUpload(category, picked, category === 'PENDUKUNG' ? supportDescription.trim() : undefined);
      if (ok) {
        setPickedFiles((previous) => ({ ...previous, [key]: null }));
        if (category === 'PENDUKUNG') setSupportDescription('');
      }
    } finally {
      setUploadingKey(null);
    }
  };

  const downloadDocument = async (document: DocumentRecord) => {
    setDownloadingId(document.id);
    try {
      await downloadDocumentFile(document);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gagal mengunduh dokumen.';
      if (onDownloadError) onDownloadError(message);
      else window.alert(message);
    } finally {
      setDownloadingId(null);
    }
  };

  /** Kontrol pilih + unggah berkas untuk satu baris dokumen. */
  const uploadControl = (key: string, category: DocumentCategory, label: string) => {
    const picked = pickedFiles[key];
    return (
      <div className="space-y-2">
        <input
          ref={(element) => { fileInputs.current[key] = element; }}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label={`Input file ${label}`}
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void pickFile(key, file); }}
        />
        {picked ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-brand-soft px-2.5 py-1.5 text-xs font-medium text-brand-fg">
              <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate" title={picked.originalName}>{picked.originalName}</span>
              <button type="button" onClick={() => setPickedFiles((previous) => ({ ...previous, [key]: null }))} aria-label="Batalkan berkas terpilih" className="rounded p-0.5 hover:bg-brand/10">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </span>
            <Button size="sm" icon={Upload} loading={uploadingKey === key} disabled={busy || (Boolean(uploadingKey) && uploadingKey !== key)} onClick={() => void uploadRow(key, category)}>
              {uploadingKey === key ? 'Mengunggah…' : 'Unggah'}
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="secondary" icon={Paperclip} disabled={busy || Boolean(uploadingKey)} onClick={() => fileInputs.current[key]?.click()}>
            Pilih berkas
          </Button>
        )}
        {rowErrors[key] && <p role="alert" className="text-xs font-medium text-danger">{rowErrors[key]}</p>}
      </div>
    );
  };

  const renderRow = (key: string, category: DocumentCategory, document: DocumentRecord | undefined, title: string) => {
    const status: DisplayStatus = document?.status ?? 'BELUM';
    const meta = STATUS_META[status];
    const Icon = meta.icon;
    const uploadAllowed = canUpload && status !== 'TERVERIFIKASI' && category !== 'PENDUKUNG';
    return (
      <li key={key} className="flex flex-col gap-4 px-4 py-4 sm:flex-row sm:items-start sm:px-5" data-document-category={category} data-document-status={status}>
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', meta.iconClass)}>
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium text-ink">{title}</p>
              <Badge tone={meta.tone}>{meta.label}</Badge>
            </div>
            {document && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                <button type="button" onClick={() => onView(document)} className="inline-flex min-w-0 items-center gap-1 font-medium text-brand-fg hover:underline">
                  <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="max-w-[16rem] truncate" title={document.originalName}>{document.originalName}</span>
                </button>
                <span className="tabular-nums">{formatDateTime(document.createdAt)}</span>
                <span>oleh {uploaderLabel(document)}</span>
                {document.revisionNumber > 1 && <span>revisi ke-{document.revisionNumber}</span>}
              </div>
            )}
            {document && document.status !== 'MENUNGGU_VERIFIKASI' && (
              <p className="text-xs text-ink-muted">{document.status === 'TERVERIFIKASI' ? 'Diterima' : 'Ditinjau'} oleh {verifierLabel(document)}</p>
            )}
            {document?.status === 'PERLU_REVISI' && document.reviewNote && (
              <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger"><span className="font-semibold">Alasan:</span> {document.reviewNote}</p>
            )}
          </div>
        </div>
        <div className="space-y-2 sm:w-64 sm:shrink-0 sm:text-right [&>*]:sm:ml-auto">
          {uploadAllowed ? (
            uploadControl(key, category, title)
          ) : document && status === 'TERVERIFIKASI' && allowDownload ? (
            <Button size="sm" variant="secondary" icon={Download} loading={downloadingId === document.id} onClick={() => void downloadDocument(document)} aria-label={`Download ${document.originalName}`}>
              Unduh
            </Button>
          ) : (
            <p className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" /> {status === 'TERVERIFIKASI' ? 'Sudah diterima' : canUpload ? 'Tidak dapat diganti' : 'Unggah ditutup'}
            </p>
          )}
          {document && renderReview && <div className="sm:flex sm:justify-end">{renderReview(document)}</div>}
        </div>
      </li>
    );
  };

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-card" aria-label={`Dokumen persyaratan ${application.applicationNumber}`}>
      <header className="space-y-4 border-b border-line p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-section-title">Dokumen persyaratan</h3>
            <p className="mt-0.5 text-xs text-ink-muted">{application.applicationNumber} · PDF, JPG, atau PNG maks. 5 MB per berkas</p>
          </div>
          <p className="text-sm text-ink-soft"><span className="font-display text-xl font-bold tabular-nums text-ink">{accepted}</span>/{requiredCategories.length} diterima</p>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Progres dokumen diterima">
          <div className="h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${percent}%` }} />
        </div>
        <div className="flex flex-wrap gap-2">
          {(['BELUM', 'MENUNGGU_VERIFIKASI', 'PERLU_REVISI', 'TERVERIFIKASI'] as DisplayStatus[]).map((status) => (
            <Badge key={status} tone={STATUS_META[status].tone} icon={false}>{STATUS_META[status].label}: {count(status)}</Badge>
          ))}
        </div>
        <Alert tone={canUpload ? 'info' : application.documentsSubmittedAt ? 'success' : closedStages.includes(application.stage) ? 'danger' : 'warning'}>{canUpload ? uploadHint : lockedMessage}</Alert>
      </header>

      <ul className="divide-y divide-line" aria-label={`Tabel dokumen ${application.applicationNumber}`}>
        {rows.map(({ category, document }) => renderRow(category, category, document, DOCUMENT_CATEGORY_LABELS[category] || category))}
        {supportingDocuments.map((document) => renderRow(document.id, 'PENDUKUNG', document, `${DOCUMENT_CATEGORY_LABELS.PENDUKUNG}: ${document.description || '-'}`))}
        {canUpload && (
          <li className="flex flex-col gap-4 bg-canvas/50 px-4 py-4 sm:flex-row sm:items-start sm:px-5" data-document-category="PENDUKUNG_BARU">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-ink-muted ring-1 ring-line">
                <FileText className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">{DOCUMENT_CATEGORY_LABELS.PENDUKUNG} <span className="font-normal text-ink-muted">(opsional)</span></p>
                <Input
                  value={supportDescription}
                  maxLength={500}
                  onChange={(event) => { setSupportDescription(event.target.value); setRowErrors((previous) => ({ ...previous, PENDUKUNG_BARU: '' })); }}
                  placeholder="Nama dokumen, mis. Surat keterangan domisili"
                  aria-label="Nama dokumen lainnya"
                  className="mt-2 h-9 max-w-sm"
                />
              </div>
            </div>
            <div className="sm:w-64 sm:shrink-0 sm:text-right [&>*]:sm:ml-auto">{uploadControl('PENDUKUNG_BARU', 'PENDUKUNG', DOCUMENT_CATEGORY_LABELS.PENDUKUNG)}</div>
          </li>
        )}
      </ul>

      {canUpload && onSubmitDocuments && (
        <footer className="flex flex-col gap-3 border-t border-line bg-canvas/50 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className={cn('text-sm', complete ? 'font-medium text-success' : 'text-ink-muted')}>
            {complete ? 'Seluruh dokumen wajib sudah diterima dan siap dikirim ke bank.' : 'Kirim ke bank tersedia setelah seluruh dokumen wajib berstatus Diterima.'}
          </p>
          <Button icon={Send} disabled={busy || !complete} onClick={() => setConfirmSubmit(true)}>Submit dokumen lengkap</Button>
        </footer>
      )}

      <ConfirmModal
        open={confirmSubmit}
        title="Kirim dokumen ke bank?"
        message="Seluruh dokumen wajib sudah diterima. Setelah dikirim, dokumen tidak dapat diubah dan pengajuan berlanjut ke tahap Pengajuan ke Bank."
        confirmLabel="Ya, kirim ke bank"
        onCancel={() => setConfirmSubmit(false)}
        onConfirm={() => {
          setConfirmSubmit(false);
          void onSubmitDocuments?.();
        }}
      />
    </section>
  );
}

interface DocumentFileFieldProps {
  id: string;
  label: string;
  required?: boolean;
  value: DocumentUpload | null;
  maxBytes?: number;
  /** Teks format yang diterima (default: PDF, JPG, PNG). */
  formatsLabel?: string;
  /** Foto yang dipilih otomatis dijadikan PDF. */
  imagesToPdf?: boolean;
  /**
   * Nama berkas otomatis "<DOKUMEN> <NAMA KONSUMEN>" (mis. "KTP PANI.jpg") — sama persis dengan nama yang
   * disimpan server (buildDocumentFileName). Kosong = tampilkan nama file asli.
   */
  autoName?: { category: DocumentCategory; customerName: string };
  onChange: (upload: DocumentUpload | null) => void;
  onError: (message: string) => void;
}

/** Kolom pilih berkas (KTP/KK awal pengajuan). */
export function DocumentFileField({ id, label, required, value, maxBytes = 3 * 1024 * 1024, formatsLabel = 'PDF, JPG, PNG', imagesToPdf = false, autoName, onChange, onError }: DocumentFileFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const displayName = value && autoName
    ? buildDocumentFileName(autoName.category, autoName.customerName, value.mimeType, value.originalName)
    : value?.originalName;
  return (
    <div className={cn('flex min-w-0 items-center gap-3 rounded-xl border p-3 transition-colors', value ? 'border-success/30 bg-success-soft/60' : 'border-dashed border-line-strong bg-surface')} data-document-field={id}>
      <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', value ? 'bg-surface text-success' : 'bg-canvas text-ink-muted')}>
        {value ? <CircleCheck className="h-5 w-5" aria-hidden="true" /> : <FileText className="h-5 w-5" aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-sm font-medium text-ink">
          {label}
          {required && <span className="text-danger" aria-hidden="true"> *</span>}
        </label>
        {/* Nama berkas dipotong (…); keterangan format boleh turun baris agar tidak melebarkan layout di HP. */}
        <p className={cn('text-xs', value ? 'truncate font-medium text-success' : 'break-words text-ink-muted')} title={value ? (autoName ? `Disimpan sebagai ${displayName} · berkas asli: ${value.originalName}` : value.originalName) : undefined}>
          {value ? displayName : `${formatsLabel} maks. ${Math.floor(maxBytes / (1024 * 1024))} MB`}
        </p>
        {value && autoName && <p className="text-[11px] text-ink-muted">Nama dokumen otomatis</p>}
      </div>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          try {
            onChange(await readDocumentUpload(file, maxBytes, { imagesToPdf, label }));
          } catch (error) {
            onError(error instanceof Error ? error.message : 'Gagal membaca berkas.');
          }
        }}
      />
      {value ? (
        <button type="button" onClick={() => onChange(null)} aria-label={`Hapus berkas ${label}`} className="shrink-0 rounded-lg p-2 text-ink-muted hover:bg-surface hover:text-ink">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : (
        <Button size="sm" variant="secondary" icon={Upload} onClick={() => inputRef.current?.click()} className="shrink-0">Pilih</Button>
      )}
    </div>
  );
}
