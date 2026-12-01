import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, ScanFace } from 'lucide-react';
import { Alert, Button, Modal, cn } from '../ui/primitives';
import {
  CLIENT_FACE_RULES,
  CameraError,
  analyzeLandmarks,
  captureJpeg,
  loadFaceLandmarker,
  openFrontCamera,
  stopStream,
} from '../../lib/faceCapture';

/**
 * Kamera real-time untuk absensi wajah.
 * mode "LIVE" (absen/daftar): ambil tantangan dari server → wajah lurus (1 atau 3 foto) → kedip → toleh sesuai urutan tantangan.
 * mode "PHOTO" (absen manual): cukup satu foto wajah lurus.
 * Semua foto diverifikasi ulang di server.
 */

export type FacePurpose = 'ENROLL' | 'CHECK_IN' | 'CHECK_OUT';
type Step = 'TURN_LEFT' | 'TURN_RIGHT';

export interface FaceCaptureResult {
  challengeId?: string;
  front: string[];
  turns: string[];
}

type Phase = 'loading' | 'align' | 'blink' | 'turn' | 'submitting' | 'done' | 'error';

const STEP_TEXT: Record<Step, string> = {
  TURN_LEFT: 'Toleh perlahan ke KIRI Anda',
  TURN_RIGHT: 'Toleh perlahan ke KANAN Anda',
};

export function FaceCaptureModal({
  open,
  mode,
  purpose,
  title,
  description,
  onCancel,
  onComplete,
}: {
  open: boolean;
  mode: 'LIVE' | 'PHOTO';
  purpose: FacePurpose;
  title: string;
  description?: string;
  onCancel: () => void;
  /** Kirim hasil ke server. Lempar Error (pesan untuk pengguna) bila gagal → tombol "Coba lagi". */
  onComplete: (result: FaceCaptureResult) => Promise<void>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [hint, setHint] = useState('Menyiapkan kamera…');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({ done: 0, total: 1 });
  const [attempt, setAttempt] = useState(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const cleanup = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const frontNeeded = purpose === 'ENROLL' && mode === 'LIVE' ? 3 : 1;

    const run = async () => {
      setPhase('loading');
      setError('');
      setHint('Menyiapkan kamera…');
      try {
        let challenge: { challengeId: string; steps: Step[] } | null = null;
        if (mode === 'LIVE') {
          const response = await fetch('/api/pegawai/face/challenge', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose }),
          });
          const json = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(json.error || 'Gagal memulai verifikasi wajah.');
          challenge = json;
        }
        const [stream, landmarker] = await Promise.all([openFrontCamera(), loadFaceLandmarker()]);
        if (cancelled) return stopStream(stream);
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();

        const steps = challenge?.steps ?? [];
        const total = frontNeeded + (mode === 'LIVE' ? 1 + steps.length : 0);
        setProgress({ done: 0, total });
        const front: string[] = [];
        const turns: string[] = [];
        let stage: 'align' | 'blink' | 'turn' | 'finish' = 'align';
        let stepIndex = 0;
        let stableSince = 0;
        let lastFrontAt = 0;
        let eyesClosedSeen = false;
        const startedAt = performance.now();
        setPhase('align');

        const done = () => front.length + (stage === 'turn' || stage === 'finish' ? 1 : 0) + turns.length;

        const tick = async () => {
          if (cancelled) return;
          const now = performance.now();
          if (now - startedAt > 150_000) {
            setPhase('error');
            setError('Waktu verifikasi habis. Tekan "Coba lagi".');
            cleanup();
            return;
          }
          if (video.readyState >= 2) {
            const info = analyzeLandmarks(landmarker, video, now);
            if (!info) {
              stableSince = 0;
              setHint('Wajah tidak terlihat. Hadapkan wajah ke kamera.');
            } else if (info.faceCount > 1) {
              stableSince = 0;
              setHint('Terlihat lebih dari satu wajah. Pastikan hanya Anda di depan kamera.');
            } else if (info.widthRatio < CLIENT_FACE_RULES.minWidthRatio) {
              stableSince = 0;
              setHint('Dekatkan wajah ke kamera.');
            } else if (info.widthRatio > CLIENT_FACE_RULES.maxWidthRatio) {
              stableSince = 0;
              setHint('Terlalu dekat. Jauhkan sedikit.');
            } else if (stage === 'align') {
              const centered = Math.abs(info.centerX - 0.5) < 0.2 && Math.abs(info.centerY - 0.5) < 0.25;
              if (!centered) {
                stableSince = 0;
                setHint('Posisikan wajah di tengah lingkaran.');
              } else if (Math.abs(info.yaw) > CLIENT_FACE_RULES.frontalMaxYaw) {
                stableSince = 0;
                setHint('Hadap lurus ke kamera.');
              } else {
                if (!stableSince) stableSince = now;
                setHint(frontNeeded > 1 ? `Tahan… foto ${front.length + 1} dari ${frontNeeded}` : 'Tahan posisi…');
                if (now - stableSince > 700 && now - lastFrontAt > 600) {
                  front.push(captureJpeg(video));
                  lastFrontAt = now;
                  setProgress({ done: done(), total });
                  if (front.length >= frontNeeded) {
                    if (mode === 'PHOTO') {
                      stage = 'finish';
                    } else {
                      stage = 'blink';
                      stableSince = 0;
                      setPhase('blink');
                    }
                  }
                }
              }
            } else if (stage === 'blink') {
              setHint('Kedipkan mata Anda.');
              if (info.blink > CLIENT_FACE_RULES.blinkClosed) eyesClosedSeen = true;
              else if (eyesClosedSeen && info.blink < CLIENT_FACE_RULES.blinkOpen) {
                stage = steps.length ? 'turn' : 'finish';
                setPhase('turn');
                setProgress({ done: done(), total });
              }
            } else if (stage === 'turn') {
              const step = steps[stepIndex];
              const wantLeft = step === 'TURN_LEFT';
              // Setelah menoleh, kembali lurus dulu sebelum langkah berikutnya.
              const needsCenter = turns.length > stepIndex;
              if (needsCenter) {
                setHint('Kembali hadap lurus.');
                if (Math.abs(info.yaw) < CLIENT_FACE_RULES.frontalMaxYaw) stepIndex += 1;
              } else {
                setHint(STEP_TEXT[step]);
                const reached = wantLeft ? info.yaw >= CLIENT_FACE_RULES.turnMinYaw : info.yaw <= -CLIENT_FACE_RULES.turnMinYaw;
                if (reached) {
                  if (!stableSince) stableSince = now;
                  if (now - stableSince > 250) {
                    turns.push(captureJpeg(video));
                    stableSince = 0;
                    setProgress({ done: done(), total });
                    if (turns.length >= steps.length) stage = 'finish';
                  }
                } else {
                  stableSince = 0;
                }
              }
            }
          }
          if (stage === 'finish') {
            cleanup();
            setProgress({ done: total, total });
            setPhase('submitting');
            setHint('Memverifikasi wajah di server…');
            try {
              await onCompleteRef.current({ challengeId: challenge?.challengeId, front, turns });
              if (!cancelled) setPhase('done');
            } catch (submitError) {
              if (cancelled) return;
              setPhase('error');
              setError(submitError instanceof Error ? submitError.message : 'Verifikasi wajah gagal.');
            }
            return;
          }
          rafRef.current = requestAnimationFrame(() => void tick());
        };
        rafRef.current = requestAnimationFrame(() => void tick());
      } catch (startError) {
        cleanup();
        if (cancelled) return;
        setPhase('error');
        setError(
          startError instanceof CameraError || startError instanceof Error
            ? startError.message
            : 'Kamera atau pendeteksi wajah gagal dimuat. Periksa koneksi lalu coba lagi.'
        );
      }
    };
    void run();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [open, mode, purpose, attempt, cleanup]);

  const active = phase === 'align' || phase === 'blink' || phase === 'turn';
  return (
    <Modal
      open={open}
      onClose={() => {
        if (phase !== 'submitting') onCancel();
      }}
      title={title}
      description={description}
      footer={
        <div className="flex w-full flex-wrap justify-end gap-2">
          {phase === 'error' && <Button icon={RefreshCw} onClick={() => setAttempt((value) => value + 1)}>Coba lagi</Button>}
          <Button variant="secondary" disabled={phase === 'submitting'} onClick={onCancel}>{phase === 'done' ? 'Tutup' : 'Batal'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="relative mx-auto aspect-[3/4] w-full max-w-xs overflow-hidden rounded-2xl bg-ink sm:aspect-[4/3] sm:max-w-md">
          {/* Pratinjau dicerminkan agar terasa seperti cermin; foto yang dikirim TIDAK dicerminkan. */}
          <video ref={videoRef} playsInline muted className={cn('h-full w-full -scale-x-100 object-cover', !active && 'opacity-40')} />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <div className={cn(
              'h-[70%] w-[55%] rounded-[50%] border-4 transition-colors',
              phase === 'turn' || phase === 'blink' ? 'border-brand' : active ? 'border-white/70' : 'border-transparent'
            )} />
          </div>
          {phase === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white">
              <Camera className="h-8 w-8 animate-pulse" aria-hidden="true" />
              <span className="text-sm">Menyiapkan kamera…</span>
            </div>
          )}
          {phase === 'submitting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white">
              <ScanFace className="h-8 w-8 animate-pulse" aria-hidden="true" />
              <span className="text-sm">Memverifikasi…</span>
            </div>
          )}
          {phase === 'done' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-success/80 text-white">
              <CheckCircle2 className="h-10 w-10" aria-hidden="true" />
              <span className="text-sm font-semibold">Berhasil</span>
            </div>
          )}
        </div>

        {active && (
          <p role="status" aria-live="polite" className="text-center text-base font-semibold text-ink">{hint}</p>
        )}
        {(active || phase === 'submitting') && (
          <div className="mx-auto flex max-w-xs gap-1.5" aria-label={`Langkah ${progress.done} dari ${progress.total}`}>
            {Array.from({ length: progress.total }, (_, index) => (
              <span key={index} className={cn('h-1.5 flex-1 rounded-full', index < progress.done ? 'bg-brand' : 'bg-line-strong')} />
            ))}
          </div>
        )}
        {phase === 'error' && <Alert tone="danger">{error}</Alert>}
        {active && (
          <p className="text-center text-xs text-ink-muted">
            Lepas masker & kacamata gelap, pastikan wajah terkena cahaya. Foto disimpan sebagai bukti absensi.
          </p>
        )}
      </div>
    </Modal>
  );
}
