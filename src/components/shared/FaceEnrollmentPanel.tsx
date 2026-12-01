import { useCallback, useEffect, useState } from 'react';
import { ScanFace, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Alert, Badge, Button, Card, Modal, SectionHeader } from '../ui/primitives';
import { FaceCaptureModal, type FaceCaptureResult } from './FaceCaptureModal';
import type { FaceEnrollmentSummary } from '../../shared/types';

interface EnrollmentData {
  active: FaceEnrollmentSummary | null;
  pending: FaceEnrollmentSummary | null;
  lastRejected: FaceEnrollmentSummary | null;
  faceRequired: boolean;
  modelsReady: boolean;
  consentText: string;
}

const formatDateTime = (value?: string) =>
  value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '-';

/** Pendaftaran wajah pegawai: persetujuan (UU PDP) → 3 foto depan + kedip + toleh → menunggu persetujuan Admin. */
export function FaceEnrollmentPanel({ onChanged }: { onChanged?: () => void }) {
  const { addToast } = useApp();
  const [data, setData] = useState<EnrollmentData | null>(null);
  const [error, setError] = useState('');
  const [consentOpen, setConsentOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/pegawai/face/enrollment', { credentials: 'include' });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Gagal memuat data wajah.');
      setData(json);
      setError('');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Gagal memuat data wajah.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitEnrollment = async (result: FaceCaptureResult) => {
    const response = await fetch('/api/pegawai/face/enroll', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId: result.challengeId, frames: { front: result.front, turns: result.turns }, consent: true }),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || 'Pendaftaran wajah gagal.');
    setCapturing(false);
    addToast('success', 'Wajah terkirim. Menunggu persetujuan Admin.');
    await load();
    onChanged?.();
  };

  const deleteData = async () => {
    setDeleting(true);
    try {
      const response = await fetch('/api/pegawai/face/enrollment', { method: 'DELETE', credentials: 'include' });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || 'Gagal menghapus data wajah.');
      addToast('success', 'Data wajah Anda sudah dihapus.');
      setConfirmDelete(false);
      await load();
      onChanged?.();
    } catch (deleteError) {
      addToast('error', deleteError instanceof Error ? deleteError.message : 'Gagal menghapus data wajah.');
    } finally {
      setDeleting(false);
    }
  };

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return null;

  const status = data.active ? 'AKTIF' : data.pending ? 'MENUNGGU' : data.lastRejected ? 'DITOLAK' : 'BELUM';
  const hasData = Boolean(data.active || data.pending);

  return (
    <Card>
      <SectionHeader
        title="Wajah untuk absensi"
        description={data.faceRequired ? 'Absen masuk & pulang memakai verifikasi wajah.' : 'Daftarkan wajah Anda sekarang agar siap saat verifikasi wajah diaktifkan Admin.'}
        actions={
          status === 'AKTIF' ? <Badge tone="success">Aktif</Badge>
            : status === 'MENUNGGU' ? <Badge tone="warning">Menunggu persetujuan</Badge>
              : status === 'DITOLAK' ? <Badge tone="danger">Ditolak</Badge>
                : <Badge tone="neutral">Belum terdaftar</Badge>
        }
      />
      <div className="mt-4 space-y-3 text-sm">
        {!data.modelsReady && <Alert tone="warning">Fitur pengenalan wajah belum siap di server. Hubungi Admin.</Alert>}
        {data.active && <p className="text-ink-soft">Disetujui {data.active.decidedByName ? `oleh ${data.active.decidedByName} ` : ''}pada {formatDateTime(data.active.decidedAt)}.</p>}
        {data.pending && <p className="text-ink-soft">Pendaftaran {data.active ? 'ulang ' : ''}dikirim {formatDateTime(data.pending.createdAt)} — menunggu persetujuan Admin.</p>}
        {status === 'DITOLAK' && data.lastRejected?.rejectionReason && (
          <Alert tone="danger" title="Pendaftaran ditolak">{data.lastRejected.rejectionReason}</Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button icon={ScanFace} disabled={!data.modelsReady} onClick={() => { setConsent(false); setConsentOpen(true); }}>
            {hasData || status === 'DITOLAK' ? 'Daftar ulang wajah' : 'Daftarkan wajah'}
          </Button>
          {hasData && (
            <Button variant="ghost" icon={Trash2} onClick={() => setConfirmDelete(true)}>Hapus data wajah saya</Button>
          )}
        </div>
      </div>

      <Modal
        open={consentOpen}
        onClose={() => setConsentOpen(false)}
        title="Persetujuan data wajah"
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={() => setConsentOpen(false)}>Batal</Button>
            <Button disabled={!consent} onClick={() => { setConsentOpen(false); setCapturing(true); }}>Lanjut ke kamera</Button>
          </div>
        }
      >
        <div className="space-y-4 text-sm text-ink-soft">
          <p>{data.consentText}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Ambil di tempat terang, wajah tanpa masker/kacamata gelap.</li>
            <li>Kamera mengambil 3 foto wajah lurus, lalu Anda diminta berkedip dan menoleh.</li>
            <li>Admin meninjau foto sebelum wajah aktif.</li>
          </ul>
          <label className="flex items-start gap-2 text-ink">
            <input type="checkbox" className="mt-1" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <span>Saya telah membaca dan menyetujui pemrosesan data wajah saya.</span>
          </label>
        </div>
      </Modal>

      <FaceCaptureModal
        open={capturing}
        mode="LIVE"
        purpose="ENROLL"
        title="Pendaftaran wajah"
        onCancel={() => setCapturing(false)}
        onComplete={submitEnrollment}
      />

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Hapus data wajah?"
        description="Template wajah dan foto pendaftaran Anda dihapus permanen. Bila verifikasi wajah diwajibkan, absensi Anda selanjutnya memerlukan persetujuan Admin sampai Anda mendaftar ulang."
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" disabled={deleting} onClick={() => setConfirmDelete(false)}>Batal</Button>
            <Button variant="danger" loading={deleting} onClick={deleteData}>Hapus</Button>
          </div>
        }
      />
    </Card>
  );
}
