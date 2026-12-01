import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, Upload } from 'lucide-react';
import { calculateCommissionAmount, formatRupiah } from '../../shared/domain';
import { useDocumentViewer } from './DocumentViewer';
import { NumberInput } from '../ui/primitives';
import { UPLOAD_ACCEPT_DOCUMENTS, prepareUploadFile } from '../../lib/fileUpload';
import type {
  Application,
  Commission,
  CommissionPayment,
  Customer,
  Employee,
  HouseType,
  HouseUnit,
  Sale,
} from '../../shared/types';

export interface AkadCommissionRow {
  application: Application;
  customer?: Customer;
  employee?: Employee;
  unit?: HouseUnit;
  commission?: Commission;
  payment?: CommissionPayment;
  suggestedAmount: number;
}

/** Baris komisi = satu pengajuan yang sudah mencapai tahap Akad (atau Serah Terima). */
export function buildAkadCommissionRows(params: {
  applications: Application[];
  customers: Customer[];
  employees: Employee[];
  houseUnits: HouseUnit[];
  houseTypes: HouseType[];
  sales: Sale[];
  commissions: Commission[];
  commissionPayments: CommissionPayment[];
}): AkadCommissionRow[] {
  const { applications, customers, employees, houseUnits, houseTypes, sales, commissions, commissionPayments } = params;
  return applications
    .filter((application) => application.stage === 'AKAD' || application.stage === 'SERAH_TERIMA')
    .sort((left, right) => (right.akadDate || right.updatedAt).localeCompare(left.akadDate || left.updatedAt))
    .map((application) => {
      const customer = customers.find((entry) => entry.id === application.customerId);
      const employee = employees.find((entry) => entry.id === (application.employeeId || customer?.employeeId));
      const unit = houseUnits.find((entry) => entry.id === application.houseUnitId);
      const houseType = houseTypes.find((entry) => entry.id === application.houseTypeId);
      const saleIds = new Set(sales.filter((sale) => sale.applicationId === application.id).map((sale) => sale.id));
      const commission = commissions.find(
        (entry) => entry.status !== 'DIBATALKAN'
          && (entry.applicationId === application.id || saleIds.has(entry.saleId))
      );
      const payment = commission
        ? commissionPayments
          .filter((entry) => entry.commissionId === commission.id)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
        : undefined;
      const price = unit?.price || houseType?.price || 0;
      const suggestedAmount = commission?.amount
        || (employee ? calculateCommissionAmount(price, 'PERSENTASE', employee.commissionRatePercent) : 0);
      return { application, customer, employee, unit, commission, payment, suggestedAmount };
    });
}

function formatDate(value?: string) {
  if (!value) return '-';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
}

export function AkadCommissionPanel({
  rows,
  onReload,
  onNotify,
  onOpenCustomer,
  onOpenEmployee,
}: {
  rows: AkadCommissionRow[];
  onReload: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onOpenCustomer: (customerId: string) => void;
  onOpenEmployee: (employee: Employee) => void;
}) {
  const { openDocument, viewer } = useDocumentViewer();
  const [payTarget, setPayTarget] = useState<AkadCommissionRow | null>(null);
  const paidCount = useMemo(() => rows.filter((row) => row.commission?.status === 'DIBAYARKAN').length, [rows]);

  return (
    <div className="bg-surface rounded-xl border border-line p-6 relative overflow-x-auto">
      {viewer}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold text-ink">Pembayaran Komisi Marketing PJ</h2>
          <p className="mt-1 text-xs text-ink-muted">Konsumen otomatis masuk ke daftar ini ketika pengajuannya mencapai tahap Akad.</p>
        </div>
        <span className="rounded-full bg-canvas px-3 py-1 text-xs font-semibold text-ink-soft">
          {paidCount}/{rows.length} sudah dibayarkan
        </span>
      </div>
      <table className="w-full min-w-[900px] text-sm text-left">
        <thead>
          <tr className="border-b border-line text-xs text-ink-muted">
            <th className="py-2 pr-4">No</th>
            <th className="py-2 pr-4">Nama Marketing</th>
            <th className="py-2 pr-4">Nama Konsumen</th>
            <th className="py-2 pr-4">Blok Unit</th>
            <th className="py-2 pr-4">Tanggal Akad</th>
            <th className="py-2 pr-4">Bukti Pembayaran</th>
            <th className="py-2 pr-4">Tanggal Pembayaran</th>
            <th className="py-2">Aksi</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="py-6 text-center text-xs text-ink-muted">Belum ada konsumen yang mencapai tahap Akad.</td>
            </tr>
          ) : rows.map((row, index) => {
            const paid = row.commission?.status === 'DIBAYARKAN';
            return (
              <tr key={row.application.id} className="align-top">
                <td className="py-2.5 pr-4 text-xs text-ink-muted">{index + 1}</td>
                <td className="py-2.5 pr-4 text-xs">
                  {row.employee ? (
                    <button type="button" onClick={() => onOpenEmployee(row.employee!)} className="text-left font-semibold text-brand-fg underline decoration-dotted underline-offset-2 hover:decoration-solid">
                      {row.employee.name}
                    </button>
                  ) : '-'}
                </td>
                <td className="py-2.5 pr-4 font-semibold text-brand-fg">
                  {row.customer ? (
                    <button type="button" onClick={() => onOpenCustomer(row.customer!.id)} className="text-left underline decoration-dotted underline-offset-2 hover:decoration-solid">
                      {row.customer.name}
                    </button>
                  ) : row.application.applicantName}
                </td>
                <td className="py-2.5 pr-4 text-xs">{row.unit?.blockCode || '-'}</td>
                <td className="py-2.5 pr-4 text-xs">{formatDate(row.application.akadDate)}</td>
                <td className="py-2.5 pr-4 text-xs">
                  {row.payment?.proofStorageKey ? (
                    <button
                      type="button"
                      onClick={() => openDocument({
                        url: `/api/commission-payments/${row.payment!.id}/proof`,
                        fileName: row.payment!.proofOriginalName || 'bukti-pembayaran',
                        mimeType: row.payment!.proofMimeType,
                        title: `Bukti Pembayaran Komisi · ${row.employee?.name || ''}`,
                      })}
                      className="rounded-md border border-brand px-2.5 py-1 font-semibold text-brand-fg hover:bg-brand hover:text-white"
                    >
                      Lihat Bukti
                    </button>
                  ) : paid ? <span className="text-ink-muted">Tanpa berkas</span> : '-'}
                </td>
                <td className="py-2.5 pr-4 text-xs">{paid ? formatDate(row.payment?.paymentDate) : '-'}</td>
                <td className="py-2.5 text-xs">
                  {paid ? (
                    <span className="inline-block rounded-full bg-success-soft px-2.5 py-1 font-semibold text-success">
                      Dibayarkan{row.payment ? ` · ${formatRupiah(row.payment.amountPaid)}` : ''}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={!row.employee}
                      title={row.employee ? 'Bayarkan komisi ke Marketing PJ' : 'Marketing PJ belum ditetapkan'}
                      onClick={() => setPayTarget(row)}
                      className="rounded-lg bg-success px-3 py-1.5 font-semibold text-white hover:bg-success/90 disabled:opacity-50"
                    >
                      Dibayarkan
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {payTarget && (
        <PayCommissionModal
          row={payTarget}
          onClose={() => setPayTarget(null)}
          onDone={async () => {
            setPayTarget(null);
            await onReload();
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

function PayCommissionModal({
  row,
  onClose,
  onDone,
  onNotify,
}: {
  row: AkadCommissionRow;
  onClose: () => void;
  onDone: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [paymentDate, setPaymentDate] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  });
  const [amount, setAmount] = useState<number>(row.suggestedAmount);
  const [file, setFile] = useState<{ originalName: string; mimeType: string; base64Data: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const handleFile = async (selected: File | undefined) => {
    if (!selected) return setFile(null);
    try {
      const prepared = await prepareUploadFile(selected, { maxBytes: 5 * 1024 * 1024, allowPdf: true, label: 'Bukti pembayaran' });
      setFile({ originalName: prepared.originalName, mimeType: prepared.mimeType, base64Data: prepared.dataUrl });
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Berkas tidak dapat dibaca.');
      setFile(null);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) return onNotify('error', 'Unggah bukti pembayaran terlebih dahulu.');
    if (!paymentDate) return onNotify('error', 'Isi tanggal pembayaran.');
    if (!(amount > 0)) return onNotify('error', 'Nominal komisi harus lebih dari 0.');
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/commissions/akad/${row.application.id}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ paymentDate, amount, ...file }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 404 && /endpoint api tidak ditemukan/i.test(String(result.error || ''))) {
          onNotify('error', 'Server belum memuat fitur pembayaran komisi. Hentikan lalu jalankan ulang server (npm run dev), kemudian coba lagi.');
        } else if (response.status === 413) {
          onNotify('error', 'Ukuran bukti pembayaran terlalu besar. Gunakan berkas maksimal 5 MB.');
        } else if (response.status === 401) {
          onNotify('error', 'Sesi login berakhir. Silakan login kembali sebagai Admin.');
        } else {
          onNotify('error', result.error || `Pembayaran komisi gagal disimpan (HTTP ${response.status}).`);
        }
        return;
      }
      onNotify('success', `Komisi ${row.employee?.name || 'Marketing PJ'} untuk ${row.application.applicantName} dicatat sebagai dibayarkan.`);
      await onDone();
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-brand-strong/70 p-3"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}
    >
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pay-commission-title"
        className="w-full max-w-lg space-y-4 rounded-xl border border-line bg-surface p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="pay-commission-title" className="font-display text-base font-bold text-ink">Bayarkan Komisi</h3>
            <p className="mt-1 text-xs text-ink-soft">
              {row.employee?.name} · konsumen {row.customer?.name || row.application.applicantName}
              {row.unit ? ` · blok ${row.unit.blockCode}` : ''} · akad {formatDate(row.application.akadDate)}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="inline-flex items-center gap-1 rounded-lg border border-line-strong px-2.5 py-1.5 text-xs font-semibold text-ink-soft hover:bg-canvas">
            <LogOut className="h-3.5 w-3.5" /> Keluar
          </button>
        </div>

        <label className="block text-xs font-semibold text-ink-soft">
          Bukti pembayaran * <span className="font-normal text-ink-muted">(PDF/JPG/PNG, maks 5 MB)</span>
          <span className="mt-1 flex items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2">
            <Upload className="h-4 w-4 text-ink-muted" />
            <input
              required
              type="file"
              accept={UPLOAD_ACCEPT_DOCUMENTS}
              onChange={(event) => handleFile(event.target.files?.[0])}
              className="block w-full text-xs font-normal"
            />
          </span>
          {file && <span className="mt-1 block font-normal text-success">{file.originalName}</span>}
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-ink-soft">
            Tanggal pembayaran *
            <input required type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="mt-1 w-full rounded-lg border border-line-strong px-3 py-2 text-sm font-normal" />
          </label>
          <label className="block text-xs font-semibold text-ink-soft">
            Nominal komisi (Rp) *
            <NumberInput required min={1} step="any" emptyWhenZero value={amount} onValueChange={setAmount} className="mt-1 font-normal tabular-nums" />
            <span className="mt-1 block font-normal text-ink-muted">{formatRupiah(amount || 0)}</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-line-strong px-4 py-2 text-xs font-semibold text-ink-soft">Batal</button>
          <button type="submit" disabled={busy || !file} className="rounded-lg bg-success px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
            {busy ? 'Menyimpan...' : 'Simpan Pembayaran'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
