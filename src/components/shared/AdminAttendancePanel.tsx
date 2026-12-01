import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, LocateFixed, Plus, Save, Trash2, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useRealtimeRefresh } from '../../lib/realtime';
import { getDeviceLocation } from '../../lib/faceCapture';
import { Alert, Badge, Button, Card, Field, Input, Modal, SectionHeader, Tabs, Textarea } from '../ui/primitives';
import { EmptyState } from '../ui/SharedUI';
import type { AttendanceConfig, EmployeeAttendance, FaceEnrollmentSummary } from '../../shared/types';

/**
 * Menu Admin "Absensi & Wajah":
 *  1. Pengaturan: wajib wajah, lokasi kantor + radius (default 100 m), IP/Wi-Fi kantor.
 *  2. Pendaftaran wajah pegawai menunggu persetujuan (lihat 3 foto, peringatan wajah mirip pegawai lain).
 *  3. Absen manual (wajah gagal / belum terdaftar) menunggu persetujuan.
 */

type ManualRecord = EmployeeAttendance & { employeeName?: string; employeePosition?: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((json as { error?: string }).error || 'Permintaan gagal diproses.');
  return json as T;
}

const formatDateTime = (value?: string) =>
  value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '-';
const percent = (value?: number) => (value === undefined ? '-' : `${Math.round(value * 100)}%`);

function Toggle({ id, checked, onChange, label, description }: { id: string; checked: boolean; onChange: (value: boolean) => void; label: string; description: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-4 hover:bg-canvas">
      <input id={id} type="checkbox" className="mt-1 h-4 w-4" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="block text-sm font-semibold text-ink">{label}</span>
        <span className="block text-xs text-ink-muted">{description}</span>
      </span>
    </label>
  );
}

function SettingsCard() {
  const { addToast } = useApp();
  const [config, setConfig] = useState<AttendanceConfig | null>(null);
  const [clientIp, setClientIp] = useState('');
  const [modelsReady, setModelsReady] = useState(true);
  const [ipText, setIpText] = useState('');
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ config: AttendanceConfig; clientIp: string; modelsReady: boolean }>('/api/admin/attendance/config')
      .then((data) => {
        setConfig(data.config);
        setClientIp(data.clientIp);
        setModelsReady(data.modelsReady);
        setIpText(data.config.allowedIps.join('\n'));
      })
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : 'Gagal memuat pengaturan.'));
  }, []);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!config) return null;

  const update = (patch: Partial<AttendanceConfig>) => setConfig({ ...config, ...patch });
  const useMyLocation = async () => {
    setLocating(true);
    try {
      const location = await getDeviceLocation();
      update({ officeLatitude: Number(location.latitude.toFixed(7)), officeLongitude: Number(location.longitude.toFixed(7)) });
      addToast('success', `Lokasi diambil (akurasi ±${Math.round(location.accuracy)} m). Pastikan Anda sedang di kantor, lalu simpan.`);
    } catch (locationError) {
      addToast('error', locationError instanceof Error ? locationError.message : 'Lokasi tidak tersedia.');
    } finally {
      setLocating(false);
    }
  };
  const save = async () => {
    setSaving(true);
    try {
      const allowedIps = ipText.split(/[\n,]+/).map((entry) => entry.trim()).filter(Boolean);
      const data = await api<{ config: AttendanceConfig }>('/api/admin/attendance/config', { method: 'PUT', body: JSON.stringify({ ...config, allowedIps }) });
      setConfig(data.config);
      setIpText(data.config.allowedIps.join('\n'));
      addToast('success', 'Pengaturan absensi disimpan.');
    } catch (saveError) {
      addToast('error', saveError instanceof Error ? saveError.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <SectionHeader
        title="Pengaturan absensi"
        description="Berlaku untuk absen hadir dan absen pulang. Izin & sakit tidak memerlukan wajah/lokasi."
        actions={<Button icon={Save} loading={saving} onClick={save}>Simpan</Button>}
      />
      <div className="mt-5 space-y-4">
        {!modelsReady && <Alert tone="warning">Model pengenalan wajah belum terpasang di server. Jalankan <code>npm run face:models</code>.</Alert>}
        <Toggle id="cfg-face" checked={config.faceRequired} onChange={(value) => update({ faceRequired: value })}
          label="Wajib verifikasi wajah" description="Pegawai harus mendaftarkan wajah (disetujui Admin). Gagal 3× → absen manual dengan persetujuan Admin. Foto absensi dihapus otomatis tiap tanggal 1 pukul 00:01 WIB." />
        <Toggle id="cfg-gps" checked={config.gpsRequired} onChange={(value) => update({ gpsRequired: value })}
          label="Wajib berada di lokasi kantor (GPS)" description="Absen ditolak bila pegawai di luar radius dari koordinat kantor." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Latitude kantor" htmlFor="cfg-lat">
            <Input id="cfg-lat" inputMode="decimal" value={config.officeLatitude ?? ''} onChange={(event) => update({ officeLatitude: event.target.value === '' ? null : (event.target.value as unknown as number) })} placeholder="-0.0263" />
          </Field>
          <Field label="Longitude kantor" htmlFor="cfg-lng">
            <Input id="cfg-lng" inputMode="decimal" value={config.officeLongitude ?? ''} onChange={(event) => update({ officeLongitude: event.target.value === '' ? null : (event.target.value as unknown as number) })} placeholder="109.3425" />
          </Field>
          <Field label="Radius (meter)" htmlFor="cfg-radius" hint="Standar 100 m.">
            <Input id="cfg-radius" type="number" min={20} max={5000} value={config.radiusMeters} onChange={(event) => update({ radiusMeters: Number(event.target.value) })} />
          </Field>
          <Field label="Batas akurasi GPS (meter)" htmlFor="cfg-accuracy" hint="Lokasi dengan akurasi lebih buruk dari ini ditolak.">
            <Input id="cfg-accuracy" type="number" min={10} max={1000} value={config.maxAccuracyMeters} onChange={(event) => update({ maxAccuracyMeters: Number(event.target.value) })} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" icon={LocateFixed} loading={locating} onClick={useMyLocation}>Pakai lokasi saya sekarang</Button>
          {config.officeLatitude !== null && config.officeLongitude !== null && (
            <a className="text-sm font-semibold text-brand-fg underline" target="_blank" rel="noopener noreferrer"
              href={`https://www.openstreetmap.org/?mlat=${config.officeLatitude}&mlon=${config.officeLongitude}#map=18/${config.officeLatitude}/${config.officeLongitude}`}>
              Cek di peta
            </a>
          )}
        </div>
        <Toggle id="cfg-ip" checked={config.ipRequired} onChange={(value) => update({ ipRequired: value })}
          label="Wajib terhubung jaringan (IP) kantor" description="Pegawai harus memakai Wi-Fi kantor. Data seluler ditolak." />
        <Field label="IP publik kantor (satu per baris, boleh CIDR mis. 103.10.20.0/24)" htmlFor="cfg-ips">
          <Textarea id="cfg-ips" rows={3} value={ipText} onChange={(event) => setIpText(event.target.value)} placeholder="103.10.20.30" />
        </Field>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-ink-muted">IP Anda saat ini: <strong className="text-ink">{clientIp}</strong></span>
          <Button variant="secondary" size="sm" icon={Plus} onClick={() => setIpText((text) => (text.split('\n').map((line) => line.trim()).includes(clientIp) ? text : `${text.trim()}\n${clientIp}`.trim()))}>
            Tambahkan IP saya
          </Button>
        </div>
        <p className="text-xs text-ink-muted">
          Tambahkan IP saat Anda tersambung ke Wi-Fi kantor. Bila server di belakang proxy/CDN, atur <code>TRUST_PROXY_HOPS</code> agar IP terbaca benar.
          {config.updatedAt && ` Terakhir diubah ${formatDateTime(config.updatedAt)}${config.updatedByName ? ` oleh ${config.updatedByName}` : ''}.`}
        </p>
      </div>
    </Card>
  );
}

function RejectDialog({ open, title, onCancel, onConfirm }: { open: boolean; title: string; onCancel: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setReason('');
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onCancel}>Batal</Button>
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={async () => {
            setBusy(true);
            try {
              await onConfirm(reason.trim());
            } finally {
              setBusy(false);
            }
          }}>Tolak</Button>
        </div>
      }
    >
      <Field label="Alasan (dikirim ke pegawai)" htmlFor="reject-reason" required>
        <Textarea id="reject-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </Modal>
  );
}

function EnrollmentsCard() {
  const { addToast, authUser } = useApp();
  const [tab, setTab] = useState<'MENUNGGU' | 'AKTIF'>('MENUNGGU');
  const [items, setItems] = useState<FaceEnrollmentSummary[] | null>(null);
  const [rejecting, setRejecting] = useState<FaceEnrollmentSummary | null>(null);
  const [deleting, setDeleting] = useState<FaceEnrollmentSummary | null>(null);
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    try {
      setItems((await api<{ enrollments: FaceEnrollmentSummary[] }>(`/api/admin/face/enrollments?status=${tab}`)).enrollments);
    } catch (loadError) {
      addToast('error', loadError instanceof Error ? loadError.message : 'Gagal memuat pendaftaran wajah.');
    }
  }, [tab, addToast]);
  useEffect(() => {
    void load();
  }, [load]);
  useRealtimeRefresh(load);

  const decide = async (item: FaceEnrollmentSummary, decision: 'SETUJUI' | 'TOLAK', reason?: string) => {
    setBusyId(item.id);
    try {
      await api(`/api/admin/face/enrollments/${item.id}/decision`, { method: 'PUT', body: JSON.stringify({ decision, reason }) });
      addToast('success', decision === 'SETUJUI' ? `Wajah ${item.employeeName} diaktifkan.` : 'Pendaftaran ditolak.');
      setRejecting(null);
      await load();
    } catch (decideError) {
      addToast('error', decideError instanceof Error ? decideError.message : 'Gagal memproses.');
    } finally {
      setBusyId('');
    }
  };
  const remove = async (item: FaceEnrollmentSummary) => {
    setBusyId(item.id);
    try {
      await api(`/api/admin/face/enrollments/${item.id}`, { method: 'DELETE' });
      addToast('success', `Data wajah ${item.employeeName} dihapus.`);
      setDeleting(null);
      await load();
    } catch (deleteError) {
      addToast('error', deleteError instanceof Error ? deleteError.message : 'Gagal menghapus.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <Card>
      <SectionHeader title="Pendaftaran wajah pegawai" description="Periksa ketiga foto benar wajah pegawai yang bersangkutan sebelum menyetujui." />
      <Tabs className="mt-4" value={tab} onChange={setTab} tabs={[{ id: 'MENUNGGU', label: 'Menunggu' }, { id: 'AKTIF', label: 'Aktif' }]} />
      <div className="mt-4 space-y-4">
        {items && items.length === 0 && <EmptyState icon={CheckCircle2} title={tab === 'MENUNGGU' ? 'Tidak ada pendaftaran menunggu' : 'Belum ada wajah aktif'} description={tab === 'MENUNGGU' ? 'Pendaftaran wajah baru dari pegawai akan muncul di sini.' : 'Wajah yang sudah disetujui akan muncul di sini.'} compact />}
        {items?.map((item) => (
          <div key={item.id} className="rounded-xl border border-line p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-ink">{item.employeeName || item.employeeId}</p>
                <p className="text-xs text-ink-muted">{item.employeePosition} · dikirim {formatDateTime(item.createdAt)} · skor wajah asli {percent(item.liveScore)}</p>
                {item.status === 'AKTIF' && <p className="text-xs text-ink-muted">Disetujui {item.decidedByName ? `oleh ${item.decidedByName} ` : ''}{formatDateTime(item.decidedAt)}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {item.status === 'MENUNGGU' && item.userId !== authUser?.id && (
                  <>
                    <Button size="sm" icon={CheckCircle2} loading={busyId === item.id} onClick={() => decide(item, 'SETUJUI')}>Setujui</Button>
                    <Button size="sm" variant="secondary" icon={XCircle} disabled={busyId === item.id} onClick={() => setRejecting(item)}>Tolak</Button>
                  </>
                )}
                {item.status === 'AKTIF' && (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setDeleting(item)}>Hapus data wajah</Button>
                )}
              </div>
            </div>
            {item.duplicateEmployeeId && (
              <div className="mt-3">
                <Alert tone="danger" title="Wajah mirip pegawai lain">
                  Kemiripan {percent(item.duplicateScore)} dengan wajah aktif milik <strong>{item.duplicateEmployeeName || item.duplicateEmployeeId}</strong>. Pastikan ini bukan titip absen.
                </Alert>
              </div>
            )}
            {item.photoCount > 0 && (
              <div className="mt-3 flex gap-2">
                {Array.from({ length: item.photoCount }, (_, index) => (
                  <img key={index} src={`/api/admin/face/enrollments/${item.id}/photo/${index}`} alt={`Foto wajah ${index + 1} ${item.employeeName || ''}`}
                    className="h-24 w-24 rounded-lg border border-line object-cover sm:h-28 sm:w-28" loading="lazy" />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <RejectDialog open={Boolean(rejecting)} title={`Tolak wajah ${rejecting?.employeeName ?? ''}`} onCancel={() => setRejecting(null)} onConfirm={(reason) => decide(rejecting!, 'TOLAK', reason)} />
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={`Hapus data wajah ${deleting?.employeeName ?? ''}?`}
        description="Template & foto wajah dihapus permanen. Pegawai harus mendaftar ulang; sementara itu absensinya memakai jalur manual."
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeleting(null)}>Batal</Button>
            <Button variant="danger" loading={busyId === deleting?.id} onClick={() => deleting && remove(deleting)}>Hapus</Button>
          </div>
        }
      />
    </Card>
  );
}

function ManualReviewsCard() {
  const { addToast, authUser } = useApp();
  const [records, setRecords] = useState<ManualRecord[] | null>(null);
  const [rejecting, setRejecting] = useState<{ record: ManualRecord; phase: 'CHECK_IN' | 'CHECK_OUT' } | null>(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      setRecords((await api<{ records: ManualRecord[] }>('/api/admin/attendance/manual-reviews')).records);
    } catch (loadError) {
      addToast('error', loadError instanceof Error ? loadError.message : 'Gagal memuat absen manual.');
    }
  }, [addToast]);
  useEffect(() => {
    void load();
  }, [load]);
  useRealtimeRefresh(load);

  const decide = async (record: ManualRecord, phase: 'CHECK_IN' | 'CHECK_OUT', decision: 'SETUJUI' | 'TOLAK', reason?: string) => {
    setBusy(`${record.id}:${phase}`);
    try {
      await api(`/api/admin/attendance/${record.id}/review`, { method: 'PUT', body: JSON.stringify({ phase, decision, reason }) });
      addToast('success', decision === 'SETUJUI' ? 'Absen manual disetujui.' : 'Absen manual ditolak.');
      setRejecting(null);
      await load();
    } catch (decideError) {
      addToast('error', decideError instanceof Error ? decideError.message : 'Gagal memproses.');
    } finally {
      setBusy('');
    }
  };

  const pendingItems = (records || []).flatMap((record) =>
    (['CHECK_IN', 'CHECK_OUT'] as const)
      .filter((phase) => (phase === 'CHECK_IN' ? record.checkInVerification : record.checkOutVerification)?.review?.status === 'MENUNGGU')
      .map((phase) => ({ record, phase, verification: (phase === 'CHECK_IN' ? record.checkInVerification : record.checkOutVerification)! }))
  );

  return (
    <Card>
      <SectionHeader title="Absen manual menunggu persetujuan" description="Muncul bila wajah gagal dikenali 3× atau wajah pegawai belum aktif. Cocokkan foto dengan pegawai." />
      <div className="mt-4 space-y-3">
        {records && pendingItems.length === 0 && <EmptyState icon={CheckCircle2} title="Tidak ada absen manual menunggu" description="Absen tanpa verifikasi wajah yang perlu disetujui akan muncul di sini." compact />}
        {pendingItems.map(({ record, phase, verification }) => (
          <div key={`${record.id}:${phase}`} className="flex flex-col gap-3 rounded-xl border border-line p-4 sm:flex-row">
            {verification.hasPhoto ? (
              <img src={`/api/attendance/${record.id}/photo/${phase === 'CHECK_IN' ? 'masuk' : 'pulang'}`} alt={`Foto absen ${record.employeeName || ''}`}
                className="h-28 w-28 shrink-0 rounded-lg border border-line object-cover" loading="lazy" />
            ) : (
              <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-xs text-ink-muted">Foto dihapus</div>
            )}
            <div className="min-w-0 flex-1 space-y-1 text-sm">
              <p className="font-semibold text-ink">{record.employeeName} <span className="font-normal text-ink-muted">· {record.employeePosition}</span></p>
              <p className="text-ink-soft">
                <Badge tone="warning">{phase === 'CHECK_IN' ? 'Absen masuk' : 'Absen pulang'}</Badge>{' '}
                {record.date} · {formatDateTime(phase === 'CHECK_IN' ? record.checkInAt : record.checkOutAt)}
              </p>
              <p className="text-ink-soft">Alasan: {verification.manualReason}</p>
              <p className="text-xs text-ink-muted">
                {verification.distanceMeters !== undefined ? `±${verification.distanceMeters} m dari kantor · ` : ''}IP {verification.ipAddress || '-'}
              </p>
            </div>
            {authUser && (
              <div className="flex shrink-0 gap-2 sm:flex-col">
                <Button size="sm" icon={CheckCircle2} loading={busy === `${record.id}:${phase}`} onClick={() => decide(record, phase, 'SETUJUI')}>Setujui</Button>
                <Button size="sm" variant="secondary" icon={XCircle} disabled={Boolean(busy)} onClick={() => setRejecting({ record, phase })}>Tolak</Button>
              </div>
            )}
          </div>
        ))}
      </div>
      <RejectDialog
        open={Boolean(rejecting)}
        title={`Tolak absen manual ${rejecting?.record.employeeName ?? ''}`}
        onCancel={() => setRejecting(null)}
        onConfirm={(reason) => decide(rejecting!.record, rejecting!.phase, 'TOLAK', reason)}
      />
    </Card>
  );
}

export function AdminAttendancePanel() {
  return (
    <div className="space-y-6">
      <ManualReviewsCard />
      <EnrollmentsCard />
      <SettingsCard />
    </div>
  );
}
