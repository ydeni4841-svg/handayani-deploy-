import { useRealtimeRefresh } from '../../lib/realtime';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, FileText, Pencil, Send, Wallet, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { FINANCE_REQUEST_TOP_LABELS, financeRequestDocumentName, financeRequestStatusLabel, formatRupiah } from '../../shared/domain';
import type { FinanceRequest, FinanceRequestTop } from '../../shared/types';
import { Alert, Badge, Button, Card, Field, Input, Modal, NumberInput, SectionHeader, Select, TableShell, Td, Textarea, Th, cn, type Tone } from '../ui/primitives';
import { EmptyState } from '../ui/SharedUI';
import { useDocumentViewer } from './DocumentViewer';
import { DocumentFileField, type DocumentUpload } from './DocumentChecklist';

/**
 * Pengajuan keuangan pegawai.
 * - FinanceRequestPanel: form + tabel "Permohonan Pengajuan Keuangan" milik pengaju (pegawai berizin / Admin).
 * - FinanceRequestReview: tabel untuk menu Keuangan — setujui/tolak, cairkan (cash) / lunasi (kredit), dikelompokkan per TOP.
 */

const OTHER = 'LAINNYA';
const DOC_MAX = 10 * 1024 * 1024;

type Category = { id: string; name: string };
type Requester = { name: string; position: string; today: string };

const formatDate = (value?: string) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

function statusTone(request: FinanceRequest): Tone {
  if (request.status === 'DITOLAK') return 'danger';
  if (request.status === 'MENUNGGU') return 'warning';
  if (request.status === 'DISETUJUI') return 'info';
  return 'success';
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((json as { error?: string }).error || 'Permintaan gagal diproses.');
  return json as T;
}

function PdfField({ id, label, required, value, onChange, onError }: { id: string; label: string; required?: boolean; value: DocumentUpload | null; onChange: (value: DocumentUpload | null) => void; onError: (message: string) => void }) {
  // Foto dari kamera/galeri HP otomatis dijadikan PDF; berkas yang tersimpan selalu PDF.
  return (
    <div className="min-w-0">
      <DocumentFileField
        id={id}
        label={label}
        required={required}
        maxBytes={DOC_MAX}
        formatsLabel="PDF atau foto (otomatis jadi PDF),"
        imagesToPdf
        value={value}
        onChange={(upload) => {
          if (upload && upload.mimeType !== 'application/pdf') {
            onError('Dokumen permohonan harus berupa PDF.');
            onChange(null);
            return;
          }
          onChange(upload);
        }}
        onError={onError}
      />
    </div>
  );
}

interface FormState {
  amount: number;
  categoryId: string;
  categoryOther: string;
  description: string;
  top: FinanceRequestTop | '';
  document: DocumentUpload | null;
}
const EMPTY_FORM: FormState = { amount: 0, categoryId: '', categoryOther: '', description: '', top: '', document: null };

function formError(form: FormState, requireDocument: boolean): string | null {
  if (!(form.amount > 0)) return 'Isi jumlah pengajuan.';
  if (!form.categoryId) return 'Pilih kategori.';
  if (form.categoryId === OTHER && form.categoryOther.trim().length < 3) return 'Tulis nama kategori lainnya.';
  if (form.description.trim().length < 5) return 'Isi keterangan/tujuan (minimal 5 karakter).';
  if (!form.top) return 'Pilih TOP: Cash atau Kredit.';
  if (requireDocument && !form.document) return 'Unggah dokumen permohonan (PDF).';
  return null;
}

/** Pratinjau nama dokumen otomatis (sama dengan yang dibuat server). */
function documentNamePreview(form: FormState, categories: Category[], requester: { name: string; date: string } | null): string {
  const categoryName = form.categoryId === OTHER ? form.categoryOther.trim() : categories.find((category) => category.id === form.categoryId)?.name || '';
  if (!requester || !categoryName || !form.top) return 'Otomatis setelah kategori & TOP dipilih';
  return financeRequestDocumentName({ categoryName, requesterName: requester.name, top: form.top, requestDate: requester.date });
}

function RequestFields({ idPrefix, form, setForm, categories, documentRequired, onError, requester }: {
  idPrefix: string; form: FormState; setForm: (next: FormState) => void; categories: Category[]; documentRequired: boolean; onError: (message: string) => void;
  requester: { name: string; date: string } | null;
}) {
  return (
    <>
      <Field label="Jumlah (Rp)" htmlFor={`${idPrefix}-amount`} required hint={form.amount > 0 ? formatRupiah(form.amount) : 'Nominal dalam Rupiah.'}>
        <NumberInput id={`${idPrefix}-amount`} min={1} step={1} inputMode="numeric" emptyWhenZero className="tabular-nums" value={form.amount} onValueChange={(value) => setForm({ ...form, amount: Math.max(0, value) })} />
      </Field>
      <Field label="Kategori" htmlFor={`${idPrefix}-category`} required>
        <Select id={`${idPrefix}-category`} value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
          <option value="">Pilih kategori</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          <option value={OTHER}>Lainnya…</option>
        </Select>
      </Field>
      {form.categoryId === OTHER && (
        <Field label="Nama kategori lainnya" htmlFor={`${idPrefix}-category-other`} required>
          <Input id={`${idPrefix}-category-other`} maxLength={80} value={form.categoryOther} onChange={(event) => setForm({ ...form, categoryOther: event.target.value })} placeholder="mis. Sewa tenda pameran" />
        </Field>
      )}
      <Field label="TOP (termin pembayaran)" htmlFor={`${idPrefix}-top-cash`} required hint="Cash = dibayar langsung (pengeluaran). Kredit = dicatat sebagai hutang.">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="TOP">
          {(['CASH', 'KREDIT'] as const).map((top) => (
            <label key={top} htmlFor={`${idPrefix}-top-${top.toLowerCase()}`} className={cn(
              'flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border text-sm font-medium transition-colors',
              form.top === top ? 'border-brand bg-brand-soft text-brand-fg' : 'border-line-strong text-ink-soft hover:bg-canvas'
            )}>
              <input id={`${idPrefix}-top-${top.toLowerCase()}`} type="radio" name={`${idPrefix}-top`} className="sr-only" checked={form.top === top} onChange={() => setForm({ ...form, top })} />
              {FINANCE_REQUEST_TOP_LABELS[top]}
            </label>
          ))}
        </div>
      </Field>
      <Field label="Keterangan / tujuan" htmlFor={`${idPrefix}-description`} required className="sm:col-span-2">
        <Textarea id={`${idPrefix}-description`} rows={2} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="mis. Pembelian brosur untuk pameran akhir pekan" />
      </Field>
      <div className="sm:col-span-2">
        <PdfField id={`${idPrefix}-document`} label={documentRequired ? 'Dokumen permohonan' : 'Ganti dokumen permohonan (opsional)'} required={documentRequired} value={form.document} onChange={(document) => setForm({ ...form, document })} onError={onError} />
      </div>
      <Field label="Nama dokumen (otomatis)" htmlFor={`${idPrefix}-document-name`} className="sm:col-span-2" hint="Nama berkas yang Anda unggah diganti otomatis: Pengajuan - Kategori - Nama pegawai - TOP - Tanggal pengajuan.">
        <Input id={`${idPrefix}-document-name`} readOnly value={documentNamePreview(form, categories, requester)} />
      </Field>
    </>
  );
}

const toPayload = (form: FormState) => ({
  amount: form.amount,
  categoryId: form.categoryId,
  categoryOther: form.categoryOther,
  description: form.description,
  top: form.top,
  ...(form.document ? { document: form.document } : {}),
});

function RequestRowCells({ request, onViewDocument }: { request: FinanceRequest; onViewDocument: () => void }) {
  return (
    <>
      <Td className="whitespace-nowrap">
        <span className="block tabular-nums">{formatDate(request.requestDate)}</span>
        <span className="block font-mono text-xs text-ink-muted">{request.requestNumber}</span>
      </Td>
      <Td>
        <span className="block font-medium text-ink">{request.requesterName}</span>
        <span className="block text-xs text-ink-muted">{request.requesterPosition}</span>
      </Td>
      <Td>
        <span className="block font-semibold tabular-nums text-ink">{formatRupiah(request.amount)}</span>
        <span className="block max-w-[16rem] truncate text-xs text-ink-muted" title={`${request.categoryName} · ${request.description}`}>{request.categoryName} · {request.description}</span>
      </Td>
      <Td><Badge tone={request.top === 'CASH' ? 'neutral' : 'accent'} icon={false}>{FINANCE_REQUEST_TOP_LABELS[request.top]}</Badge></Td>
      <Td>
        <button type="button" onClick={onViewDocument} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-fg hover:underline">
          <FileText className="h-4 w-4" aria-hidden="true" /> Lihat
        </button>
      </Td>
    </>
  );
}

function StatusCell({ request, onViewProof }: { request: FinanceRequest; onViewProof: () => void }) {
  return (
    <Td className="min-w-[11rem] text-xs">
      <Badge tone={statusTone(request)}>{financeRequestStatusLabel(request)}</Badge>
      {request.status === 'DITOLAK' && request.rejectionReason && <span className="mt-1 block text-danger">Alasan: {request.rejectionReason}</span>}
      {(request.status === 'DICAIRKAN' || request.status === 'LUNAS') && (
        <span className="mt-1 block text-ink-muted">
          {formatDate(request.settlementDate)} ·{' '}
          <button type="button" onClick={onViewProof} className="font-semibold text-brand-fg underline decoration-dotted underline-offset-2">bukti</button>
        </span>
      )}
      {request.decidedByName && request.status !== 'MENUNGGU' && <span className="mt-1 block text-ink-muted">oleh {request.decidedByName}</span>}
    </Td>
  );
}

// ======================================================================= Pengaju
export function FinanceRequestPanel() {
  const { addToast } = useApp();
  const { openDocument, viewer } = useDocumentViewer();
  const [requester, setRequester] = useState<Requester | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [requests, setRequests] = useState<FinanceRequest[]>([]);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState('SEMUA');
  const [editing, setEditing] = useState<{ request: FinanceRequest; form: FormState } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ requester: Requester; categories: Category[]; requests: FinanceRequest[] }>('/api/finance-requests/mine');
      setRequester(data.requester);
      setCategories(data.categories);
      setRequests(data.requests);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Gagal memuat pengajuan.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Real-time: keputusan/pencairan oleh Admin langsung terlihat oleh pemohon.
  useRealtimeRefresh(load);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = formError(form, true);
    if (problem) return addToast('error', problem);
    setSaving(true);
    try {
      const { request } = await api<{ request: FinanceRequest }>('/api/finance-requests', { method: 'POST', body: JSON.stringify(toPayload(form)) });
      addToast('success', `Pengajuan ${request.requestNumber} terkirim ke bagian keuangan.`);
      setForm(EMPTY_FORM);
      await load();
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal mengirim pengajuan.');
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const problem = formError(editing.form, false);
    if (problem) return addToast('error', problem);
    setSaving(true);
    try {
      await api(`/api/finance-requests/${editing.request.id}`, { method: 'PUT', body: JSON.stringify(toPayload(editing.form)) });
      addToast('success', `Pengajuan ${editing.request.requestNumber} diperbarui.`);
      setEditing(null);
      await load();
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal menyimpan perubahan.');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (request: FinanceRequest) => {
    const known = categories.some((category) => category.id === request.categoryId);
    setEditing({
      request,
      form: {
        amount: request.amount,
        categoryId: known ? request.categoryId : OTHER,
        categoryOther: known ? '' : request.categoryName,
        description: request.description,
        top: request.top,
        document: null,
      },
    });
  };

  const viewDocument = (request: FinanceRequest) => openDocument({ url: `/api/finance-requests/${request.id}/document`, fileName: request.documentOriginalName, mimeType: request.documentMimeType, title: `Dokumen ${request.requestNumber}` });
  const viewProof = (request: FinanceRequest) => openDocument({ url: `/api/finance-requests/${request.id}/settlement-proof`, fileName: request.settlementProofOriginalName || 'bukti', mimeType: request.settlementProofMimeType, title: `Bukti pembayaran ${request.requestNumber}` });
  const visible = requests.filter((request) => statusFilter === 'SEMUA' || request.status === statusFilter);

  if (loadError) return <Alert tone="danger" title="Pengajuan keuangan tidak dapat dimuat">{loadError}</Alert>;

  return (
    <div className="space-y-6">
      <Card>
        <SectionHeader title="Form pengajuan keuangan" description="Nama, jabatan, dan tanggal diisi otomatis dari akun Anda. Pengajuan dikirim ke bagian keuangan untuk disetujui." />
        <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2 [&>*]:min-w-0" data-testid="finance-request-form">
          <Field label="Tanggal pengajuan" htmlFor="fr-date"><Input id="fr-date" readOnly value={requester ? formatDate(requester.today) : '…'} /></Field>
          <Field label="Nama pegawai" htmlFor="fr-name"><Input id="fr-name" readOnly value={requester?.name || '…'} /></Field>
          <Field label="Jabatan" htmlFor="fr-position" className="sm:col-span-2"><Input id="fr-position" readOnly value={requester?.position || '…'} /></Field>
          <RequestFields idPrefix="fr" form={form} setForm={setForm} categories={categories} documentRequired onError={(message) => addToast('error', message)} requester={requester ? { name: requester.name, date: requester.today } : null} />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" icon={Send} loading={saving}>Submit pengajuan</Button>
          </div>
        </form>
      </Card>

      <Card padded={false}>
        <div className="flex flex-col gap-3 p-5 pb-4 sm:flex-row sm:items-end sm:justify-between sm:p-6 sm:pb-4">
          <SectionHeader title="Permohonan pengajuan keuangan" description="Hanya Anda dan bagian keuangan yang dapat melihat pengajuan & dokumen ini." />
          <Select aria-label="Filter status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="sm:w-52">
            <option value="SEMUA">Semua status</option>
            <option value="MENUNGGU">Menunggu</option>
            <option value="DISETUJUI">Disetujui</option>
            <option value="DICAIRKAN">Dicairkan</option>
            <option value="LUNAS">Lunas</option>
            <option value="DITOLAK">Ditolak</option>
          </Select>
        </div>
        {visible.length === 0 ? (
          <div className="px-6 pb-6"><EmptyState icon={Wallet} title={requests.length === 0 ? 'Belum ada pengajuan' : 'Tidak ada pengajuan dengan status ini'} description="Pengajuan yang Anda kirim akan muncul di sini." compact /></div>
        ) : (
          <TableShell className="rounded-none border-x-0 border-b-0 shadow-none">
            <thead>
              <tr>
                <Th>Tanggal</Th><Th>Nama & jabatan</Th><Th>Nominal</Th><Th>TOP</Th><Th>Dokumen permohonan</Th><Th>Status</Th><Th align="right">Edit</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((request) => (
                <tr key={request.id} className="border-t border-line align-top">
                  <RequestRowCells request={request} onViewDocument={() => viewDocument(request)} />
                  <StatusCell request={request} onViewProof={() => viewProof(request)} />
                  <Td align="right">
                    {request.status === 'MENUNGGU'
                      ? <Button size="sm" variant="secondary" icon={Pencil} onClick={() => startEdit(request)}>Edit</Button>
                      : <span className="text-xs text-ink-muted">Terkunci</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </Card>

      <Modal
        open={Boolean(editing)}
        onClose={() => { if (!saving) setEditing(null); }}
        size="lg"
        title={`Edit pengajuan ${editing?.request.requestNumber ?? ''}`}
        description="Pengajuan hanya dapat diedit selama masih menunggu keputusan keuangan."
        footer={<><Button variant="secondary" disabled={saving} onClick={() => setEditing(null)}>Batal</Button><Button loading={saving} onClick={() => void saveEdit()}>Simpan perubahan</Button></>}
      >
        {editing && (
          <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
            <RequestFields idPrefix="fr-edit" form={editing.form} setForm={(next) => setEditing({ ...editing, form: next })} categories={categories} documentRequired={false} onError={(message) => addToast('error', message)} requester={{ name: editing.request.requesterName, date: editing.request.requestDate }} />
          </div>
        )}
      </Modal>
      {viewer}
    </div>
  );
}

// ======================================================================= Keuangan
export function FinanceRequestReview({ onChanged }: { onChanged?: () => void | Promise<void> }) {
  const { addToast, authUser } = useApp();
  const { openDocument, viewer } = useDocumentViewer();
  const [requests, setRequests] = useState<FinanceRequest[]>([]);
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ request: FinanceRequest; reason: string } | null>(null);
  const [settling, setSettling] = useState<{ request: FinanceRequest; date: string; proof: DocumentUpload | null } | null>(null);

  const load = useCallback(async () => {
    try {
      setRequests((await api<{ requests: FinanceRequest[] }>('/api/admin/finance-requests')).requests);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Gagal memuat pengajuan keuangan.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Real-time: pengajuan baru/edit dari pegawai langsung masuk ke daftar persetujuan.
  useRealtimeRefresh(load);

  const afterChange = async (message: string) => {
    addToast('success', message);
    await load();
    await onChanged?.();
  };

  const decide = async (request: FinanceRequest, decision: 'SETUJUI' | 'TOLAK', reason = '') => {
    setBusyId(request.id);
    try {
      await api(`/api/admin/finance-requests/${request.id}/decision`, { method: 'PUT', body: JSON.stringify({ decision, reason }) });
      await afterChange(decision === 'SETUJUI'
        ? `${request.requestNumber} disetujui${request.top === 'KREDIT' ? ' — hutang bertambah.' : ' — menunggu pencairan.'}`
        : `${request.requestNumber} ditolak.`);
      return true;
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal menyimpan keputusan.');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const settle = async () => {
    if (!settling) return;
    if (!settling.proof) return addToast('error', 'Unggah bukti pembayaran (PDF atau foto).');
    setBusyId(settling.request.id);
    try {
      await api(`/api/admin/finance-requests/${settling.request.id}/settle`, { method: 'POST', body: JSON.stringify({ settlementDate: settling.date, proof: settling.proof }) });
      await afterChange(settling.request.top === 'CASH'
        ? `${settling.request.requestNumber} dicairkan — pengeluaran bertambah.`
        : `${settling.request.requestNumber} dilunasi — hutang berkurang, pengeluaran bertambah.`);
      setSettling(null);
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal menyimpan pembayaran.');
    } finally {
      setBusyId(null);
    }
  };

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  const viewDocument = (request: FinanceRequest) => openDocument({ url: `/api/finance-requests/${request.id}/document`, fileName: request.documentOriginalName, mimeType: request.documentMimeType, title: `Dokumen ${request.requestNumber} · ${request.requesterName}` });
  const viewProof = (request: FinanceRequest) => openDocument({ url: `/api/finance-requests/${request.id}/settlement-proof`, fileName: request.settlementProofOriginalName || 'bukti', mimeType: request.settlementProofMimeType, title: `Bukti pembayaran ${request.requestNumber}` });

  const groups: Array<{ key: string; title: string; description: string; rows: FinanceRequest[] }> = [
    { key: 'pending', title: 'Menunggu persetujuan', description: 'Setujui atau tolak (alasan wajib). Anda tidak dapat memutus pengajuan Anda sendiri.', rows: requests.filter((r) => r.status === 'MENUNGGU') },
    { key: 'cash', title: 'Disetujui · Cash', description: 'Pengeluaran bertambah setelah dicairkan dengan bukti pembayaran.', rows: requests.filter((r) => r.top === 'CASH' && (r.status === 'DISETUJUI' || r.status === 'DICAIRKAN')) },
    { key: 'credit', title: 'Disetujui · Kredit', description: 'Tercatat sebagai hutang sampai dilunasi dengan bukti pembayaran.', rows: requests.filter((r) => r.top === 'KREDIT' && (r.status === 'DISETUJUI' || r.status === 'LUNAS')) },
    { key: 'rejected', title: 'Ditolak', description: 'Pengajuan yang tidak disetujui beserta alasannya.', rows: requests.filter((r) => r.status === 'DITOLAK') },
  ];

  if (loadError) return <Alert tone="danger" title="Pengajuan keuangan tidak dapat dimuat">{loadError}</Alert>;

  return (
    <div data-testid="finance-request-review">
    <Card padded={false}>
      <div className="p-5 pb-2 sm:p-6 sm:pb-2">
        <SectionHeader title="Permohonan pengajuan keuangan" description="Pengajuan dari pegawai. Cash yang dicairkan masuk pengeluaran; kredit yang disetujui masuk hutang." />
      </div>
      {requests.length === 0 ? (
        <div className="px-6 pb-6"><EmptyState icon={Wallet} title="Belum ada pengajuan keuangan" description="Pengajuan dari pegawai berizin akan muncul di sini." compact /></div>
      ) : groups.map((group) => (
        <section key={group.key} className="border-t border-line" aria-labelledby={`frg-${group.key}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 sm:px-6">
            <h3 id={`frg-${group.key}`} className="text-sm font-semibold text-ink">
              {group.title} <span className="font-normal text-ink-muted">({group.rows.length})</span>
            </h3>
            <p className="text-xs text-ink-muted">{group.description}</p>
          </div>
          {group.rows.length > 0 && (
            <TableShell className="rounded-none border-x-0 border-b-0 shadow-none">
              <thead>
                <tr>
                  <Th>Tanggal</Th><Th>Nama & jabatan</Th><Th>Nominal</Th><Th>TOP</Th><Th>Dokumen permohonan</Th><Th>Status</Th><Th align="right">Aksi</Th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((request) => {
                  const own = request.requesterUserId === authUser?.id;
                  const busy = busyId === request.id;
                  return (
                    <tr key={request.id} className="border-t border-line align-top">
                      <RequestRowCells request={request} onViewDocument={() => viewDocument(request)} />
                      <StatusCell request={request} onViewProof={() => viewProof(request)} />
                      <Td align="right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {own && (request.status === 'MENUNGGU' || request.status === 'DISETUJUI') ? (
                            <span className="self-center text-xs text-ink-muted">Pengajuan Anda sendiri</span>
                          ) : request.status === 'MENUNGGU' ? (
                            <>
                              <Button size="sm" icon={CheckCircle2} loading={busy} onClick={() => void decide(request, 'SETUJUI')}>Setujui</Button>
                              <Button size="sm" variant="danger" icon={XCircle} disabled={busy} onClick={() => setRejecting({ request, reason: '' })}>Tolak</Button>
                            </>
                          ) : request.status === 'DISETUJUI' ? (
                            <Button size="sm" icon={Wallet} disabled={busy} onClick={() => setSettling({ request, date: today, proof: null })}>
                              {request.top === 'CASH' ? 'Cairkan' : 'Bayar / lunasi'}
                            </Button>
                          ) : null}
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableShell>
          )}
        </section>
      ))}

      <Modal
        open={Boolean(rejecting)}
        onClose={() => { if (!busyId) setRejecting(null); }}
        title={`Tolak ${rejecting?.request.requestNumber ?? ''}`}
        description={rejecting ? `${rejecting.request.requesterName} · ${formatRupiah(rejecting.request.amount)}. Alasan dikirim ke pegawai yang mengajukan.` : undefined}
        footer={<>
          <Button variant="secondary" disabled={Boolean(busyId)} onClick={() => setRejecting(null)}>Batal</Button>
          <Button variant="danger" loading={Boolean(busyId)} disabled={(rejecting?.reason.trim().length || 0) < 5} onClick={async () => { if (rejecting && await decide(rejecting.request, 'TOLAK', rejecting.reason.trim())) setRejecting(null); }}>Tolak pengajuan</Button>
        </>}
      >
        {rejecting && (
          <Field label="Alasan penolakan" htmlFor="fr-reject-reason" required hint="Minimal 5 karakter.">
            <Textarea id="fr-reject-reason" rows={3} maxLength={500} value={rejecting.reason} onChange={(event) => setRejecting({ ...rejecting, reason: event.target.value })} />
          </Field>
        )}
      </Modal>

      <Modal
        open={Boolean(settling)}
        onClose={() => { if (!busyId) setSettling(null); }}
        title={settling?.request.top === 'CASH' ? `Cairkan ${settling?.request.requestNumber ?? ''}` : `Lunasi kredit ${settling?.request.requestNumber ?? ''}`}
        description={settling ? `${settling.request.requesterName} · ${formatRupiah(settling.request.amount)} · ${settling.request.categoryName}. ${settling.request.top === 'CASH' ? 'Pengeluaran bertambah setelah disimpan.' : 'Hutang berkurang dan pengeluaran bertambah setelah disimpan.'}` : undefined}
        footer={<>
          <Button variant="secondary" disabled={Boolean(busyId)} onClick={() => setSettling(null)}>Batal</Button>
          <Button loading={Boolean(busyId)} disabled={!settling?.proof || !settling?.date} onClick={() => void settle()}>Simpan pembayaran</Button>
        </>}
      >
        {settling && (
          <div className="space-y-4">
            <Field label="Tanggal pembayaran" htmlFor="fr-settle-date" required>
              <Input id="fr-settle-date" type="date" max={today} value={settling.date} onChange={(event) => setSettling({ ...settling, date: event.target.value })} />
            </Field>
            <DocumentFileField
              id="fr-settle-proof"
              label="Bukti pembayaran (PDF atau foto)"
              required
              maxBytes={DOC_MAX}
              formatsLabel="PDF atau foto,"
              value={settling.proof}
              onChange={(proof) => setSettling({ ...settling, proof })}
              onError={(message) => addToast('error', message)}
            />
          </div>
        )}
      </Modal>
      {viewer}
    </Card>
    </div>
  );
}

