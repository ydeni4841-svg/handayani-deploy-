import { useState } from 'react';
import { XCircle } from 'lucide-react';
import { isAkadLockedStage } from '../../shared/domain';
import { Alert, Button, Field, Modal, Textarea } from '../ui/primitives';
import type { Application } from '../../shared/types';

type ActorMode = 'consumer' | 'marketing' | 'admin';

interface ApplicationCancellationButtonProps {
  application: Application;
  mode: ActorMode;
  onReload: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

/** Pembatalan pengajuan dengan alasan wajib. Kontrak: PUT /api/workflow/applications/:id/cancel { reason }. */
export function ApplicationCancellationButton({ application, mode, onReload, onNotify }: ApplicationCancellationButtonProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const canCancelBeforeSlik = ['PENGAJUAN_DITERIMA', 'MENUNGGU_SLIK_OJK'].includes(application.stage);
  /** DP dicatat saat mulai analisis bank; setelah itu pembatalan membuat DP hangus. */
  const dpRecorded = ['ANALISIS_BANK', 'MENUNGGU_PERSETUJUAN', 'SP3K'].includes(application.stage);

  // Setelah akad, pembatalan tidak tersedia untuk semua peran (admin, pegawai, konsumen).
  if (application.stage === 'DIBATALKAN' || isAkadLockedStage(application.stage) || (mode !== 'admin' && !canCancelBeforeSlik)) return null;

  const trimmed = reason.trim();
  const close = () => {
    if (busy) return;
    setOpen(false);
  };

  const submit = async () => {
    if (trimmed.length < 5 || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/workflow/applications/${application.id}/cancel`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reason: trimmed }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Pengajuan tidak dapat dibatalkan.');
      onNotify('success', 'Pengajuan dibatalkan dan dicatat dalam riwayat.');
      setOpen(false);
      setReason('');
      await onReload();
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Gagal membatalkan pengajuan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="ghost" size="sm" icon={XCircle} onClick={() => setOpen(true)} className="text-danger hover:bg-danger-soft hover:text-danger">
        Batalkan pengajuan
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={mode === 'admin' && !canCancelBeforeSlik ? 'Pembatalan khusus Admin' : 'Batalkan pengajuan?'}
        description={`${application.applicationNumber} · Data, dokumen, dan riwayat tetap disimpan.`}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={close}>Kembali</Button>
            <Button variant="danger" loading={busy} disabled={trimmed.length < 5} onClick={() => void submit()}>Batalkan pengajuan</Button>
          </>
        }
      >
        {dpRecorded && (
          <div className="mb-4">
            <Alert tone="warning" title="DP tidak dikembalikan">
              DP yang sudah dibayarkan tetap tercatat sebagai pemasukan (saldo kas tidak berkurang). Sisa harga rumah dihapus dari piutang.
            </Alert>
          </div>
        )}
        <Field label="Alasan pembatalan" htmlFor={`cancel-reason-${application.id}`} required hint={`${trimmed.length}/500 · minimal 5 karakter`}>
          <Textarea id={`cancel-reason-${application.id}`} required minLength={5} maxLength={500} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </Modal>
    </>
  );
}
