import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, Camera, Clock, FileText, LogOut, MapPin, ScanFace, Stethoscope, UserCheck, Wifi } from 'lucide-react';
import { useRealtimeRefresh } from '../../lib/realtime';
import { useApp } from '../../context/AppContext';
import { AttendanceProofViewer } from './AttendanceProofViewer';
import { Alert, Badge, Button, Card, DescriptionList, Field, FILE_INPUT_CLASS, Modal, Skeleton, Textarea, cn, type Tone } from '../ui/primitives';
import type { AttendanceStatus, AttendanceVerification, EmployeeAttendance } from '../../shared/types';
import { UPLOAD_ACCEPT_DOCUMENTS, prepareUploadFile } from '../../lib/fileUpload';
import { getDeviceLocation, type DeviceLocation } from '../../lib/faceCapture';
import { FaceCaptureModal, type FaceCaptureResult } from './FaceCaptureModal';
import { FaceEnrollmentPanel } from './FaceEnrollmentPanel';
import { DocumentViewer } from './DocumentViewer';

type PresencePhase = 'CHECK_IN' | 'CHECK_OUT';

interface PresenceRequirements {
  faceRequired: boolean;
  gpsRequired: boolean;
  ipRequired: boolean;
  ipAllowed: boolean;
  clientIp: string;
  office: { latitude: number; longitude: number; radiusMeters: number; maxAccuracyMeters: number } | null;
  enrollmentStatus: 'BELUM' | 'MENUNGGU' | 'AKTIF' | 'DITOLAK';
  failedAttempts: Record<PresencePhase, number>;
  maxFailedAttempts: number;
  manualAvailable: Record<PresencePhase, boolean>;
}

/** Galat API dengan info tambahan (kode, sisa percobaan, absen manual tersedia). */
class PresenceError extends Error {
  constructor(message: string, readonly details: { code?: string; manualAvailable?: boolean; failedAttempts?: number; maxFailedAttempts?: number }) {
    super(message);
  }
}

const PHASE_TEXT: Record<PresencePhase, string> = { CHECK_IN: 'absen masuk', CHECK_OUT: 'absen pulang' };

function VerificationLine({ label, value, attendanceId, phase }: { label: string; value?: AttendanceVerification; attendanceId: string; phase: 'masuk' | 'pulang' }) {
  const [viewing, setViewing] = useState(false);
  if (!value) return null;
  const review = value.review;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-ink-muted">{label}:</span>
      {value.method === 'WAJAH' && <Badge tone="success">Wajah terverifikasi</Badge>}
      {value.method === 'MANUAL' && (
        <Badge tone={review?.status === 'DISETUJUI' ? 'success' : review?.status === 'DITOLAK' ? 'danger' : 'warning'}>
          Manual · {review?.status === 'DISETUJUI' ? 'disetujui' : review?.status === 'DITOLAK' ? 'ditolak' : 'menunggu persetujuan'}
        </Badge>
      )}
      {value.distanceMeters !== undefined && <span className="text-xs text-ink-muted">±{value.distanceMeters} m dari kantor</span>}
      {value.hasPhoto && (
        <button type="button" className="text-xs font-semibold text-brand-fg underline" onClick={() => setViewing(true)}>Lihat foto</button>
      )}
      {review?.status === 'DITOLAK' && review.reason && <span className="w-full text-xs text-danger">Alasan: {review.reason}</span>}
      {viewing && (
        <DocumentViewer
          document={{ url: `/api/attendance/${encodeURIComponent(attendanceId)}/photo/${phase}`, fileName: `foto-${phase}.jpg`, mimeType: 'image/jpeg', title: `Foto absen ${phase}` }}
          onClose={() => setViewing(false)}
        />
      )}
    </div>
  );
}

interface AttendanceTodayData {
  serverTime: string;
  date: string;
  timeZone: string;
  checkInOpen: boolean;
  checkOutOpen: boolean;
  attendanceClosedReason: string | null;
  /** Mode uji: absen dibuka 24 jam setiap hari. */
  testMode?: boolean;
  permissionsUsedThisMonth: number;
  permissionLimit: number;
  record: EmployeeAttendance | null;
  requirements?: PresenceRequirements;
}

interface SickProof {
  originalName: string;
  mimeType: string;
  base64Data: string;
}

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  HADIR: 'Hadir',
  IZIN: 'Izin',
  SAKIT: 'Sakit',
  TERLAMBAT: 'Terlambat',
  DITOLAK: 'Ditolak (tidak masuk)',
};

const STATUS_TONES: Record<AttendanceStatus, Tone> = {
  HADIR: 'success',
  IZIN: 'info',
  SAKIT: 'danger',
  TERLAMBAT: 'warning',
  DITOLAK: 'danger',
};

function formatTime(value?: string): string {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function EmployeeAttendancePanel() {
  const { addToast } = useApp();
  const [attendance, setAttendance] = useState<AttendanceTodayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [leaveFormOpen, setLeaveFormOpen] = useState(false);
  const [leaveExplanation, setLeaveExplanation] = useState('');
  const [sickFormOpen, setSickFormOpen] = useState(false);
  const [sickExplanation, setSickExplanation] = useState('');
  const [sickProof, setSickProof] = useState<SickProof | null>(null);
  const [proofToView, setProofToView] = useState<EmployeeAttendance | null>(null);
  // Absen dengan verifikasi (wajah/GPS/IP)
  const [capture, setCapture] = useState<{ phase: PresencePhase; mode: 'LIVE' | 'PHOTO'; location?: DeviceLocation } | null>(null);
  const [manual, setManual] = useState<{ phase: PresencePhase; location?: DeviceLocation; message?: string } | null>(null);
  const [manualReason, setManualReason] = useState('');
  const [presenceStatus, setPresenceStatus] = useState('');

  const loadAttendance = useCallback(async () => {
    try {
      const response = await fetch('/api/pegawai/attendance/today', { credentials: 'include' });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || 'Gagal memuat data absensi.');
        return;
      }
      setAttendance(result as AttendanceTodayData);
      setError('');
    } catch {
      setError('Tidak dapat terhubung ke server untuk memuat absensi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAttendance();
    const timer = window.setInterval(loadAttendance, 30_000);
    return () => window.clearInterval(timer);
  }, [loadAttendance]);
  useRealtimeRefresh(loadAttendance);

  const submitAttendance = async (
    status: 'HADIR' | 'IZIN' | 'SAKIT',
    details?: { explanation: string; proof?: SickProof }
  ) => {
    setSaving(true);
    try {
      const response = await fetch('/api/pegawai/attendance/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status, ...details }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal mengisi absensi.');
        await loadAttendance();
        return;
      }
      await loadAttendance();
      setSickFormOpen(false);
      setSickExplanation('');
      setSickProof(null);
      setLeaveFormOpen(false);
      setLeaveExplanation('');
      addToast('success', `Absensi ${STATUS_LABELS[result.record.status as AttendanceStatus].toLowerCase()} tersimpan.`);
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan saat mengisi absensi.');
    } finally {
      setSaving(false);
    }
  };

  const handleSickProofSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareUploadFile(file, { maxBytes: 5 * 1024 * 1024, allowPdf: true, label: 'Bukti sakit' });
      setSickProof({ originalName: prepared.originalName, mimeType: prepared.mimeType, base64Data: prepared.base64Data });
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal membaca file bukti sakit.');
      input.value = '';
      setSickProof(null);
    }
  };

  const submitSickAttendance = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!sickExplanation.trim() || !sickProof) {
      addToast('error', 'Isi keterangan sakit dan unggah bukti terlebih dahulu.');
      return;
    }
    await submitAttendance('SAKIT', {
      explanation: sickExplanation.trim(),
      proof: sickProof,
    });
  };

  const submitLeaveAttendance = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!leaveExplanation.trim()) {
      addToast('error', 'Isi keterangan izin terlebih dahulu.');
      return;
    }
    await submitAttendance('IZIN', { explanation: leaveExplanation.trim() });
  };

  /** Kirim absen masuk (HADIR) / pulang beserta data verifikasi. Melempar PresenceError bila ditolak server. */
  const postPresence = async (phase: PresencePhase, verification?: Record<string, unknown>) => {
    let response: Response;
    try {
      response = await fetch(phase === 'CHECK_IN' ? '/api/pegawai/attendance/check-in' : '/api/pegawai/attendance/check-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(phase === 'CHECK_IN' ? { status: 'HADIR', verification } : { verification }),
      });
    } catch {
      throw new PresenceError('Terjadi kesalahan jaringan. Periksa koneksi lalu coba lagi.', {});
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new PresenceError(result.error || `Gagal ${PHASE_TEXT[phase]}.`, result);
    await loadAttendance();
    const status = result.record?.status as AttendanceStatus | undefined;
    const pending = (phase === 'CHECK_IN' ? result.record?.checkInVerification : result.record?.checkOutVerification)?.review?.status === 'MENUNGGU';
    addToast('success', pending
      ? `${PHASE_TEXT[phase][0].toUpperCase()}${PHASE_TEXT[phase].slice(1)} tercatat, menunggu persetujuan Admin.`
      : phase === 'CHECK_IN' && status ? `Absensi ${STATUS_LABELS[status].toLowerCase()} tersimpan.` : 'Absensi pulang berhasil disimpan.');
  };

  /** Mulai absen masuk/pulang sesuai syarat dari Admin: IP kantor → GPS → wajah (atau manual). */
  const startPresence = async (phase: PresencePhase) => {
    const req = attendance?.requirements;
    if (req?.ipRequired && !req.ipAllowed) {
      addToast('error', `Hubungkan perangkat ke Wi-Fi kantor terlebih dahulu (IP Anda: ${req.clientIp}).`);
      return;
    }
    setSaving(true);
    try {
      let location: DeviceLocation | undefined;
      if (req?.gpsRequired) {
        setPresenceStatus('Mengambil lokasi GPS…');
        try {
          location = await getDeviceLocation();
        } catch (locationError) {
          addToast('error', locationError instanceof Error ? locationError.message : 'Lokasi GPS tidak tersedia.');
          return;
        }
      }
      if (!req?.faceRequired) {
        setPresenceStatus('Menyimpan absensi…');
        await postPresence(phase, location ? { location } : undefined);
        return;
      }
      if (req.enrollmentStatus !== 'AKTIF') {
        setManualReason('');
        setManual({ phase, location, message: req.enrollmentStatus === 'MENUNGGU' ? 'Wajah Anda masih menunggu persetujuan Admin.' : 'Wajah Anda belum terdaftar.' });
        return;
      }
      if (req.manualAvailable[phase]) {
        setManualReason('');
        setManual({ phase, location, message: `Verifikasi wajah sudah gagal ${req.failedAttempts[phase]} kali hari ini.` });
        return;
      }
      setCapture({ phase, mode: 'LIVE', location });
    } catch (presenceError) {
      addToast('error', presenceError instanceof Error ? presenceError.message : `Gagal ${PHASE_TEXT[phase]}.`);
      await loadAttendance();
    } finally {
      setSaving(false);
      setPresenceStatus('');
    }
  };

  const completeLiveCapture = async (result: FaceCaptureResult) => {
    if (!capture) return;
    const { phase, location } = capture;
    try {
      await postPresence(phase, { challengeId: result.challengeId, frames: { front: result.front, turns: result.turns }, location });
      setCapture(null);
    } catch (presenceError) {
      if (presenceError instanceof PresenceError && presenceError.details.manualAvailable) {
        setCapture(null);
        setManualReason('');
        setManual({ phase, location, message: presenceError.message });
        await loadAttendance();
        return;
      }
      if (presenceError instanceof PresenceError && presenceError.details.failedAttempts !== undefined) {
        const left = Math.max(0, (presenceError.details.maxFailedAttempts ?? 3) - presenceError.details.failedAttempts);
        throw new Error(`${presenceError.message} (sisa ${left} percobaan sebelum absen manual)`);
      }
      throw presenceError;
    }
  };

  const completeManualPhoto = async (result: FaceCaptureResult) => {
    if (!capture || !manual) return;
    await postPresence(capture.phase, { mode: 'MANUAL', manualReason: manualReason.trim(), photo: result.front[0], location: capture.location });
    setCapture(null);
    setManual(null);
    setManualReason('');
  };

  const submitCheckOut = () => startPresence('CHECK_OUT');

  const serverTimeLabel = attendance?.serverTime
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }).format(new Date(attendance.serverTime))
    : '--:--';
  const serverDateLabel = attendance?.serverTime
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'full' }).format(new Date(attendance.serverTime))
    : 'Memuat waktu server…';
  const record = attendance?.record;
  const leaveQuotaReached = Boolean(attendance && attendance.permissionsUsedThisMonth >= attendance.permissionLimit);
  const leaveRemaining = Math.max(0, (attendance?.permissionLimit ?? 3) - (attendance?.permissionsUsedThisMonth ?? 0));
  const choiceDisabled = saving || !attendance?.checkInOpen;

  const options = [
    { status: 'HADIR' as const, label: 'Hadir', icon: UserCheck, hint: 'Masuk kerja hari ini', tone: 'border-success/30 text-success hover:bg-success-soft' },
    { status: 'IZIN' as const, label: 'Izin', icon: CalendarCheck, hint: leaveQuotaReached ? 'Batas izin tercapai' : `Sisa ${leaveRemaining} kali bulan ini`, tone: 'border-brand/25 text-brand-fg hover:bg-brand-soft' },
    { status: 'SAKIT' as const, label: 'Sakit', icon: Stethoscope, hint: 'Wajib unggah bukti', tone: 'border-danger/30 text-danger hover:bg-danger-soft' },
  ];

  return (
    <div className="max-w-3xl space-y-5">
      <Card padded={false}>
        <div className="flex flex-col gap-4 border-b border-line p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
              <Clock className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <p className="font-display text-2xl font-bold tabular-nums text-ink">
                {serverTimeLabel} <span className="text-sm font-medium text-ink-muted">WIB</span>
              </p>
              <p className="text-sm text-ink-soft">{serverDateLabel}</p>
            </div>
          </div>
          {attendance && (
            <div className="text-sm sm:text-right">
              <p className="text-ink-muted">Izin bulan ini</p>
              <p className={cn('font-semibold tabular-nums', leaveQuotaReached ? 'text-danger' : 'text-ink')}>
                {attendance.permissionsUsedThisMonth} / {attendance.permissionLimit}
              </p>
            </div>
          )}
        </div>

        <div className="space-y-5 p-5 sm:p-6">
          {error && <Alert tone="danger">{error}</Alert>}
          {attendance?.testMode && (
            <Alert tone="warning" title="Mode uji absensi aktif">
              Absen masuk & pulang dibuka 24 jam setiap hari (termasuk Sabtu, Minggu, dan libur). Hadir setelah 08:30 WIB tetap tercatat terlambat.
            </Alert>
          )}
          {attendance?.attendanceClosedReason && (
            <Alert tone="warning">{attendance.attendanceClosedReason} Input absensi tidak tersedia hari ini.</Alert>
          )}
          {attendance?.requirements && (attendance.requirements.faceRequired || attendance.requirements.gpsRequired || attendance.requirements.ipRequired) && (
            <div className="flex flex-wrap gap-2 text-xs" aria-label="Syarat absen hadir & pulang">
              {attendance.requirements.faceRequired && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2.5 py-1 text-ink-soft">
                  <ScanFace className="h-3.5 w-3.5" aria-hidden="true" /> Verifikasi wajah
                </span>
              )}
              {attendance.requirements.gpsRequired && attendance.requirements.office && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2.5 py-1 text-ink-soft">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Maks. {attendance.requirements.office.radiusMeters} m dari kantor
                </span>
              )}
              {attendance.requirements.ipRequired && (
                <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1',
                  attendance.requirements.ipAllowed ? 'border-success/30 text-success' : 'border-danger/30 text-danger')}>
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" /> {attendance.requirements.ipAllowed ? 'Terhubung jaringan kantor' : `Bukan jaringan kantor (IP ${attendance.requirements.clientIp})`}
                </span>
              )}
            </div>
          )}
          {presenceStatus && <p role="status" className="text-sm text-ink-muted">{presenceStatus}</p>}

          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : record ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-ink-soft">Status hari ini</span>
                <Badge tone={STATUS_TONES[record.status]}>{STATUS_LABELS[record.status]}</Badge>
              </div>
              <DescriptionList
                items={[
                  { label: 'Absen masuk', value: record.checkInAt ? `${formatTime(record.checkInAt)} WIB` : '-' },
                  { label: 'Absen pulang', value: record.checkOutAt ? `${formatTime(record.checkOutAt)} WIB` : 'Belum diisi' },
                  ...(record.explanation ? [{ label: 'Keterangan', value: record.explanation }] : []),
                ]}
              />
              <div className="space-y-2">
                <VerificationLine label="Verifikasi masuk" value={record.checkInVerification} attendanceId={record.id} phase="masuk" />
                <VerificationLine label="Verifikasi pulang" value={record.checkOutVerification} attendanceId={record.id} phase="pulang" />
              </div>
              {record.proofOriginalName && (
                <Button variant="secondary" size="sm" icon={FileText} onClick={() => setProofToView(record)}>
                  Lihat bukti sakit
                </Button>
              )}
              {(record.status === 'HADIR' || record.status === 'TERLAMBAT') && !record.checkOutAt && (
                <div className="border-t border-line pt-5">
                  <Button icon={LogOut} loading={saving} disabled={!attendance?.checkOutOpen} onClick={submitCheckOut}>
                    Absen pulang
                  </Button>
                  <p className="text-caption mt-2">{attendance?.attendanceClosedReason || (attendance?.testMode ? 'Mode uji: tombol aktif kapan saja.' : 'Tombol aktif pukul 16:00–17:00 WIB.')}</p>
                </div>
              )}
              {(record.status === 'IZIN' || record.status === 'SAKIT') && (
                <p className="border-t border-line pt-5 text-sm text-ink-muted">
                  Absen pulang tidak diperlukan untuk status {STATUS_LABELS[record.status].toLowerCase()}.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <p className="text-sm text-ink-soft">Anda belum mengisi absensi hari ini. Jika tidak mengisi, Anda dianggap tidak masuk.</p>
              {attendance && !attendance.checkInOpen && !attendance.attendanceClosedReason && (
                <Alert tone="info">Input absensi belum dibuka. Pilihan di bawah aktif mulai pukul 07:00 WIB.</Alert>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                {options.map((option) => {
                  const Icon = option.icon;
                  const expanded = option.status === 'SAKIT' ? sickFormOpen : option.status === 'IZIN' ? leaveFormOpen : undefined;
                  return (
                    <button
                      key={option.status}
                      type="button"
                      onClick={() => {
                        if (option.status === 'SAKIT') {
                          setLeaveFormOpen(false);
                          setSickFormOpen((open) => !open);
                        } else if (option.status === 'IZIN') {
                          setSickFormOpen(false);
                          setLeaveFormOpen((open) => !open);
                        } else {
                          void startPresence('CHECK_IN');
                        }
                      }}
                      disabled={choiceDisabled || (option.status === 'IZIN' && leaveQuotaReached)}
                      aria-expanded={expanded}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border bg-surface p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-50',
                        option.tone,
                        expanded && 'ring-2 ring-brand/25'
                      )}
                    >
                      <Icon className="h-6 w-6 shrink-0" aria-hidden="true" />
                      <span>
                        <span className="block text-sm font-semibold">{option.label}</span>
                        <span className="block text-xs text-ink-muted">{option.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {leaveFormOpen && (
                <form onSubmit={submitLeaveAttendance} className="animate-fade-in space-y-4 rounded-xl border border-line bg-canvas/60 p-4">
                  <Field label="Keterangan izin" htmlFor="attendance-leave-explanation" required>
                    <Textarea id="attendance-leave-explanation" required maxLength={1000} rows={3} value={leaveExplanation} onChange={(event) => setLeaveExplanation(event.target.value)} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" loading={saving} disabled={!leaveExplanation.trim()}>Kirim absensi izin</Button>
                    <Button variant="secondary" disabled={saving} onClick={() => setLeaveFormOpen(false)}>Batal</Button>
                  </div>
                </form>
              )}
              {sickFormOpen && (
                <form onSubmit={submitSickAttendance} className="animate-fade-in space-y-4 rounded-xl border border-line bg-canvas/60 p-4">
                  <Field label="Keterangan sakit" htmlFor="attendance-sick-explanation" required>
                    <Textarea id="attendance-sick-explanation" required maxLength={1000} rows={3} value={sickExplanation} onChange={(event) => setSickExplanation(event.target.value)} />
                  </Field>
                  <Field label="Bukti sakit" htmlFor="attendance-sick-proof" required hint={sickProof ? `File: ${sickProof.originalName}` : 'Foto atau PDF, maksimal 5 MB.'}>
                    <input
                      id="attendance-sick-proof"
                      type="file"
                      accept={UPLOAD_ACCEPT_DOCUMENTS}
                      required
                      onChange={handleSickProofSelect}
                      className={FILE_INPUT_CLASS}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" loading={saving} disabled={!sickProof || !sickExplanation.trim()}>Kirim absensi sakit</Button>
                    <Button variant="secondary" disabled={saving} onClick={() => setSickFormOpen(false)}>Batal</Button>
                  </div>
                </form>
              )}
              <p className="text-caption">{attendance?.testMode ? 'Mode uji: absensi aktif 24 jam.' : 'Absensi aktif mulai pukul 07:00 WIB.'} Hadir mulai pukul 08:30 WIB tercatat terlambat.</p>
            </div>
          )}
        </div>
      </Card>
      <FaceEnrollmentPanel onChanged={loadAttendance} />

      <FaceCaptureModal
        open={Boolean(capture)}
        mode={capture?.mode ?? 'LIVE'}
        purpose={capture?.phase ?? 'CHECK_IN'}
        title={capture?.mode === 'PHOTO' ? 'Foto untuk absen manual' : capture?.phase === 'CHECK_OUT' ? 'Verifikasi wajah — absen pulang' : 'Verifikasi wajah — absen masuk'}
        onCancel={() => setCapture(null)}
        onComplete={capture?.mode === 'PHOTO' ? completeManualPhoto : completeLiveCapture}
      />

      <Modal
        open={Boolean(manual) && !capture}
        onClose={() => setManual(null)}
        title={`Absen manual — ${manual ? PHASE_TEXT[manual.phase] : ''}`}
        description="Foto wajah tetap diambil sebagai bukti. Absen ini harus disetujui Admin."
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={() => setManual(null)}>Batal</Button>
            <Button icon={Camera} disabled={manualReason.trim().length < 5} onClick={() => manual && setCapture({ phase: manual.phase, mode: 'PHOTO', location: manual.location })}>
              Ambil foto & kirim
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {manual?.message && <Alert tone="warning">{manual.message}</Alert>}
          <Field label="Alasan absen manual" htmlFor="attendance-manual-reason" required hint="Contoh: wajah tidak terbaca karena cahaya ruangan redup.">
            <Textarea id="attendance-manual-reason" rows={3} maxLength={500} value={manualReason} onChange={(event) => setManualReason(event.target.value)} />
          </Field>
        </div>
      </Modal>

      {proofToView?.proofOriginalName && (
        <AttendanceProofViewer
          attendanceId={proofToView.id}
          fileName={proofToView.proofOriginalName}
          mimeType={proofToView.proofMimeType}
          onClose={() => setProofToView(null)}
        />
      )}
    </div>
  );
}
