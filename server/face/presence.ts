import { storageAdapter } from '../storage.ts';
import { getClientIp, type AuthedRequest } from '../security.ts';
import { HttpError } from '../routes/http.ts';
import { runSqlRead, runSqlWrite } from '../routes/sql-runner.ts';
import { FaceEngineUnavailableError, FaceImageError } from './engine.ts';
import { distanceMeters, isIpAllowed, normalizeIp, parseClientLocation, readAttendanceConfig } from './config.ts';
import {
  FACE_THRESHOLDS,
  FaceVerificationError,
  MAX_FAILED_FACE_ATTEMPTS,
  activeEmbeddings,
  bestMatch,
  compressAttendancePhoto,
  consumeChallenge,
  decodeJpegFrame,
  failedAttemptsToday,
  logFaceAttempt,
  verifyLiveCapture,
} from './service.ts';
import type { AttendanceConfig, AttendanceVerification, Employee } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Verifikasi kehadiran untuk absen masuk (HADIR) dan absen pulang:
 *   1. IP kantor   (bila diwajibkan)  → 403, tidak dihitung sebagai gagal wajah
 *   2. GPS ≤ radius (bila diwajibkan) → 403/400, tidak dihitung sebagai gagal wajah
 *   3. Wajah (bila diwajibkan):
 *        mode normal : tantangan liveness + cocok dengan wajah terdaftar (AKTIF)
 *        mode MANUAL : hanya bila wajah gagal ≥3× hari ini untuk tahap ini, atau wajah belum aktif;
 *                      foto tetap diambil, absen ditandai MENUNGGU persetujuan Admin.
 * Foto bukti dikompres ≤200 KB (tanpa EXIF) dan disimpan privat.
 */

export type PresencePhase = 'CHECK_IN' | 'CHECK_OUT';

export interface PresenceRequirements {
  faceRequired: boolean;
  gpsRequired: boolean;
  ipRequired: boolean;
  ipAllowed: boolean;
  clientIp: string;
  office: { latitude: number; longitude: number; radiusMeters: number; maxAccuracyMeters: number } | null;
  enrollmentStatus: 'BELUM' | 'MENUNGGU' | 'AKTIF' | 'DITOLAK';
  enrollmentRejectionReason?: string;
  failedAttempts: { CHECK_IN: number; CHECK_OUT: number };
  maxFailedAttempts: number;
  manualAvailable: { CHECK_IN: boolean; CHECK_OUT: boolean };
}

export async function enrollmentState(db: SqlExecutor, employeeId: string) {
  const { rows } = await db.query<{ status: string; rejection_reason: string | null }>(
    `SELECT status, rejection_reason FROM hck_face_enrollments WHERE employee_id = $1 AND status IN ('AKTIF', 'MENUNGGU', 'DITOLAK')
     ORDER BY CASE status WHEN 'AKTIF' THEN 0 WHEN 'MENUNGGU' THEN 1 ELSE 2 END, created_at DESC LIMIT 1`,
    [employeeId]
  );
  // AKTIF tetap dianggap aktif walau ada pendaftaran ulang yang MENUNGGU.
  const status = (rows[0]?.status as PresenceRequirements['enrollmentStatus'] | undefined) ?? 'BELUM';
  return { status, rejectionReason: status === 'DITOLAK' ? rows[0]?.rejection_reason ?? undefined : undefined };
}

export async function presenceRequirements(db: SqlExecutor, req: AuthedRequest, employee: Employee, date: string, config?: AttendanceConfig): Promise<PresenceRequirements> {
  const cfg = config ?? (await readAttendanceConfig(db));
  const clientIp = normalizeIp(getClientIp(req));
  const enrollment = await enrollmentState(db, employee.id);
  const failedIn = await failedAttemptsToday(db, employee.id, date, 'CHECK_IN');
  const failedOut = await failedAttemptsToday(db, employee.id, date, 'CHECK_OUT');
  const notActive = enrollment.status !== 'AKTIF';
  return {
    faceRequired: cfg.faceRequired,
    gpsRequired: cfg.gpsRequired,
    ipRequired: cfg.ipRequired,
    ipAllowed: !cfg.ipRequired || isIpAllowed(clientIp, cfg.allowedIps),
    clientIp,
    office: cfg.gpsRequired && cfg.officeLatitude !== null && cfg.officeLongitude !== null
      ? { latitude: cfg.officeLatitude, longitude: cfg.officeLongitude, radiusMeters: cfg.radiusMeters, maxAccuracyMeters: cfg.maxAccuracyMeters }
      : null,
    enrollmentStatus: enrollment.status,
    enrollmentRejectionReason: enrollment.rejectionReason,
    failedAttempts: { CHECK_IN: failedIn, CHECK_OUT: failedOut },
    maxFailedAttempts: MAX_FAILED_FACE_ATTEMPTS,
    manualAvailable: {
      CHECK_IN: cfg.faceRequired && (notActive || failedIn >= MAX_FAILED_FACE_ATTEMPTS),
      CHECK_OUT: cfg.faceRequired && (notActive || failedOut >= MAX_FAILED_FACE_ATTEMPTS),
    },
  };
}

export interface PresenceResult {
  verification?: AttendanceVerification;
  /** Foto yang SUDAH disimpan; hapus bila transaksi absensi gagal. */
  storedPhotoKey?: string;
}

const PHASE_LABEL: Record<PresencePhase, string> = { CHECK_IN: 'absen masuk', CHECK_OUT: 'absen pulang' };

export async function verifyPresence(req: AuthedRequest, employee: Employee, phase: PresencePhase, date: string): Promise<PresenceResult> {
  const body = (req.body || {}) as { verification?: Record<string, unknown> };
  const input = (body.verification || {}) as { mode?: unknown; challengeId?: unknown; frames?: unknown; photo?: unknown; manualReason?: unknown; location?: unknown };
  const config = await runSqlRead((db) => readAttendanceConfig(db));
  if (!config.faceRequired && !config.gpsRequired && !config.ipRequired) return {};

  const verification: AttendanceVerification = { method: config.faceRequired ? 'WAJAH' : 'TANPA_WAJAH' };

  // 1. IP kantor
  const clientIp = normalizeIp(getClientIp(req));
  verification.ipAddress = clientIp;
  if (config.ipRequired && !isIpAllowed(clientIp, config.allowedIps)) {
    throw new HttpError(403, `Anda harus terhubung ke jaringan (Wi-Fi) kantor untuk ${PHASE_LABEL[phase]}. IP Anda: ${clientIp}.`, { code: 'IP_NOT_ALLOWED' });
  }

  // 2. Lokasi GPS
  if (config.gpsRequired && config.officeLatitude !== null && config.officeLongitude !== null) {
    const location = parseClientLocation(input.location);
    if (!location) throw new HttpError(400, 'Lokasi GPS wajib diaktifkan dan diizinkan untuk absensi.', { code: 'GPS_REQUIRED' });
    if (location.accuracy > config.maxAccuracyMeters) {
      throw new HttpError(400, `Akurasi GPS terlalu rendah (±${Math.round(location.accuracy)} m). Aktifkan "lokasi akurat", keluar ke area terbuka, lalu coba lagi.`, { code: 'GPS_INACCURATE' });
    }
    const distance = distanceMeters(location.latitude, location.longitude, config.officeLatitude, config.officeLongitude);
    if (distance > config.radiusMeters) {
      throw new HttpError(403, `Anda berada ±${Math.round(distance)} m dari kantor. ${PHASE_LABEL[phase][0].toUpperCase()}${PHASE_LABEL[phase].slice(1)} hanya bisa dalam radius ${config.radiusMeters} m.`, { code: 'OUT_OF_RANGE', distanceMeters: Math.round(distance) });
    }
    Object.assign(verification, {
      latitude: Math.round(location.latitude * 1e6) / 1e6,
      longitude: Math.round(location.longitude * 1e6) / 1e6,
      accuracyMeters: Math.round(location.accuracy),
      distanceMeters: Math.round(distance),
    });
  }

  if (!config.faceRequired) return { verification };

  // 3. Wajah
  const savePhoto = async (buffer: Buffer) => {
    let compressed: Buffer;
    try {
      compressed = await compressAttendancePhoto(buffer);
    } catch {
      throw new HttpError(400, 'Foto tidak dapat diproses. Ambil ulang foto wajah Anda.');
    }
    const stored = await storageAdapter.savePrivateFile({
      folder: 'attendance-photos',
      originalName: `${phase === 'CHECK_IN' ? 'masuk' : 'pulang'}-${date}.jpg`,
      mimeType: 'image/jpeg',
      base64Data: compressed.toString('base64'),
      maxBytes: 1024 * 1024,
    });
    verification.photoStorageKey = stored.storageKey;
    verification.photoSizeBytes = stored.sizeBytes;
    return stored.storageKey;
  };

  if (input.mode === 'MANUAL') {
    const requirements = await runSqlRead((db) => presenceRequirements(db, req, employee, date, config));
    if (!requirements.manualAvailable[phase]) {
      throw new HttpError(403, `Absen manual hanya tersedia setelah verifikasi wajah gagal ${MAX_FAILED_FACE_ATTEMPTS} kali atau bila wajah Anda belum terdaftar/disetujui.`, { code: 'MANUAL_NOT_AVAILABLE' });
    }
    const reason = typeof input.manualReason === 'string' ? input.manualReason.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw new HttpError(400, 'Tulis alasan absen manual (5–500 karakter).');
    let photo: Buffer;
    try {
      photo = decodeJpegFrame(input.photo, 'Foto wajah');
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Foto wajah wajib diambil.');
    }
    verification.method = 'MANUAL';
    verification.manualReason = reason;
    verification.review = { status: 'MENUNGGU' };
    return { verification, storedPhotoKey: await savePhoto(photo) };
  }

  const logContext = { employeeId: employee.id, userId: req.session!.userId, purpose: phase, date } as const;
  try {
    const steps = await runSqlWrite((tx) => consumeChallenge(tx, input.challengeId, req.session!.userId, phase));
    const enrolled = await runSqlRead((db) => activeEmbeddings(db, employee.id));
    if (!enrolled) {
      throw new FaceVerificationError('Wajah Anda belum terdaftar atau belum disetujui Admin. Daftarkan wajah, atau gunakan absen manual.', 'NOT_ENROLLED', {}, false);
    }
    const capture = await verifyLiveCapture(input.frames, steps, 1);
    const matchScore = bestMatch(capture.fronts[0].embedding, enrolled.embeddings);
    if (matchScore < FACE_THRESHOLDS.match) {
      throw new FaceVerificationError('Wajah tidak cocok dengan wajah terdaftar. Pastikan wajah terlihat jelas tanpa masker/kacamata gelap, lalu coba lagi.', 'NO_MATCH', { matchScore, liveScore: capture.liveScore });
    }
    verification.matchScore = Math.round(matchScore * 1000) / 1000;
    verification.liveScore = Math.round(capture.liveScore * 1000) / 1000;
    const storedPhotoKey = await savePhoto(capture.frontBuffers[0]);
    await runSqlWrite((tx) => logFaceAttempt(tx, { ...logContext, success: true, matchScore, liveScore: capture.liveScore }));
    return { verification, storedPhotoKey };
  } catch (error) {
    if (error instanceof FaceEngineUnavailableError) throw new HttpError(503, error.message, { code: 'FACE_UNAVAILABLE' });
    if (error instanceof FaceImageError) error = new FaceVerificationError(error.message, 'FRAME_INVALID', {}, false);
    if (error instanceof FaceVerificationError) {
      if (error.countsAsFailure) {
        await runSqlWrite((tx) => logFaceAttempt(tx, { ...logContext, success: false, reason: error.code, ...error.scores }));
      }
      const requirements = await runSqlRead((db) => presenceRequirements(db, req, employee, date, config));
      throw new HttpError(422, error.message, {
        code: error.code,
        failedAttempts: requirements.failedAttempts[phase],
        maxFailedAttempts: MAX_FAILED_FACE_ATTEMPTS,
        manualAvailable: requirements.manualAvailable[phase],
      });
    }
    throw error;
  }
}

/** Hapus foto yang sudah tersimpan bila pencatatan absensi gagal (mis. dobel klik / jam tutup). */
export async function discardStoredPhoto(key?: string): Promise<void> {
  if (!key) return;
  await storageAdapter.deletePrivateFile(key).catch(() => {});
}

/** Versi aman untuk klien: kunci penyimpanan diganti flag hasPhoto. */
export function toSafeVerification(value?: AttendanceVerification): AttendanceVerification | undefined {
  if (!value) return undefined;
  const { photoStorageKey, ...rest } = value;
  return { ...rest, hasPhoto: Boolean(photoStorageKey) };
}
