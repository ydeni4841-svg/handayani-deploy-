import crypto from 'node:crypto';
import sharp from 'sharp';
import { makeId } from '../store.ts';
import type { SqlExecutor } from '../db/sql.ts';
import { cosineSimilarity, getFaceEngine, type FaceAnalysis } from './engine.ts';
import { decryptEmbeddings } from './crypto.ts';

/**
 * Aturan verifikasi wajah (server = sumber kebenaran).
 *
 * Alur liveness aktif: server memberi tantangan acak (urutan TOLEH_KIRI / TOLEH_KANAN), berlaku 3 menit, sekali pakai.
 * Browser (MediaPipe) memandu pengguna lalu mengirim: frame depan + satu frame per langkah tantangan.
 * Server memeriksa SEMUA frame: tepat satu wajah, arah toleh sesuai tantangan (dari landmark YuNet),
 * frame depan lolos anti-spoof pasif (MiniFASNet), dan wajah di setiap frame orang yang sama.
 *
 * Ambang dari uji model (OpenCV Zoo SFace: orang sama ±0,55–0,70; orang berbeda ≤0,25). Bisa disetel via env.
 */

const envNumber = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 && value < 1 ? value : fallback;
};
export const FACE_THRESHOLDS = {
  /** Kemiripan minimum dengan wajah terdaftar. */
  match: envNumber('FACE_MATCH_THRESHOLD', 0.4),
  /** Probabilitas wajah asli minimum (anti foto/layar). */
  live: envNumber('FACE_LIVE_THRESHOLD', 0.5),
  /** Frame toleh harus orang yang sama dengan frame depan (wajah miring → kemiripan lebih rendah). */
  sameSession: 0.2,
  /** Antar foto depan saat pendaftaran. */
  enrollConsistency: 0.5,
  frontalMaxYaw: 0.25,
  turnMinYaw: 0.3,
  minFaceWidthRatio: 0.15,
};

export const MAX_FAILED_FACE_ATTEMPTS = 3;
export const FACE_CONSENT_VERSION = '2026-11-v1';
export const CHALLENGE_TTL_MS = 3 * 60 * 1000;
const MAX_FRAME_BYTES = 1_500_000;
export const PHOTO_MAX_BYTES = 200 * 1024;

export type FacePurpose = 'ENROLL' | 'CHECK_IN' | 'CHECK_OUT';
export type ChallengeStep = 'TURN_LEFT' | 'TURN_RIGHT';

export class FaceVerificationError extends Error {
  // Field eksplisit (bukan parameter property): `npm start` menjalankan .ts langsung dengan Node (strip-only).
  readonly code: string;
  readonly scores: { matchScore?: number; liveScore?: number };
  readonly countsAsFailure: boolean;

  constructor(message: string, code: string, scores: { matchScore?: number; liveScore?: number } = {}, countsAsFailure = true) {
    super(message);
    this.name = 'FaceVerificationError';
    this.code = code;
    this.scores = scores;
    this.countsAsFailure = countsAsFailure;
  }
}

// ---------------------------------------------------------------- tantangan sekali pakai (hck_security_records)
export async function issueChallenge(db: SqlExecutor, userId: string, purpose: FacePurpose) {
  const steps: ChallengeStep[] = crypto.randomInt(2) === 0 ? ['TURN_LEFT', 'TURN_RIGHT'] : ['TURN_RIGHT', 'TURN_LEFT'];
  const challengeId = crypto.randomBytes(18).toString('base64url');
  const expiresAt = Date.now() + CHALLENGE_TTL_MS;
  await db.query('DELETE FROM hck_security_records WHERE kind = $1 AND expires_at <= NOW()', ['face_challenge']);
  await db.query(
    `INSERT INTO hck_security_records (id, kind, data, expires_at) VALUES ($1, 'face_challenge', $2::jsonb, to_timestamp($3 / 1000.0))`,
    [`face_challenge:${challengeId}`, JSON.stringify({ userId, purpose, steps }), expiresAt]
  );
  return { challengeId, steps, expiresAt: new Date(expiresAt).toISOString() };
}

/** Ambil & hapus tantangan (atomik). Gagal bila tidak ada, kedaluwarsa, milik orang lain, atau tujuan berbeda. */
export async function consumeChallenge(db: SqlExecutor, challengeId: unknown, userId: string, purpose: FacePurpose): Promise<ChallengeStep[]> {
  if (typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{10,64}$/.test(challengeId)) {
    throw new FaceVerificationError('Sesi verifikasi wajah tidak valid. Ulangi dari awal.', 'CHALLENGE_INVALID', {}, false);
  }
  const { rows } = await db.query<{ data: { userId: string; purpose: FacePurpose; steps: ChallengeStep[] }; expired: boolean }>(
    `DELETE FROM hck_security_records WHERE id = $1 AND kind = 'face_challenge' RETURNING data, expires_at <= NOW() AS expired`,
    [`face_challenge:${challengeId}`]
  );
  const row = rows[0];
  if (!row || row.expired || row.data.userId !== userId || row.data.purpose !== purpose) {
    throw new FaceVerificationError('Sesi verifikasi wajah kedaluwarsa atau tidak valid. Ulangi dari awal.', 'CHALLENGE_INVALID', {}, false);
  }
  return row.data.steps;
}

// ---------------------------------------------------------------- frame
export function decodeJpegFrame(raw: unknown, label: string): Buffer {
  if (typeof raw !== 'string' || !raw) throw new FaceVerificationError(`${label} tidak terkirim. Ulangi pengambilan wajah.`, 'FRAME_MISSING', {}, false);
  const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length < 100 || buffer.length > MAX_FRAME_BYTES || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
    throw new FaceVerificationError(`${label} harus berupa foto JPEG maksimal 1,5 MB.`, 'FRAME_INVALID', {}, false);
  }
  return buffer;
}

function requireSingleFace(analysis: FaceAnalysis, label: string): asserts analysis is FaceAnalysis & Required<Pick<FaceAnalysis, 'face' | 'embedding' | 'yaw' | 'liveScore' | 'faceWidthRatio'>> {
  if (analysis.faceCount === 0 || !analysis.face || !analysis.embedding) {
    throw new FaceVerificationError(`Wajah tidak terdeteksi pada ${label}. Pastikan wajah terlihat jelas dan cahaya cukup.`, 'NO_FACE');
  }
  if (analysis.faceCount > 1) throw new FaceVerificationError(`Terdeteksi lebih dari satu wajah pada ${label}. Pastikan hanya Anda yang terlihat di kamera.`, 'MULTIPLE_FACES');
}

export interface LiveCaptureResult {
  /** Analisis frame depan (urutan sama dengan kiriman). */
  fronts: Array<FaceAnalysis & { embedding: Float32Array; liveScore: number }>;
  frontBuffers: Buffer[];
  liveScore: number;
}

/**
 * Periksa satu sesi tangkapan: frame depan (1 untuk absen, 3 untuk pendaftaran) + frame toleh sesuai tantangan.
 */
export async function verifyLiveCapture(frames: unknown, steps: ChallengeStep[], expectedFronts: number): Promise<LiveCaptureResult> {
  const body = (frames || {}) as { front?: unknown; turns?: unknown };
  const frontRaw = Array.isArray(body.front) ? body.front : [];
  const turnRaw = Array.isArray(body.turns) ? body.turns : [];
  if (frontRaw.length !== expectedFronts || turnRaw.length !== steps.length) {
    throw new FaceVerificationError('Jumlah foto verifikasi tidak lengkap. Ulangi dari awal.', 'FRAME_MISSING', {}, false);
  }
  const frontBuffers = frontRaw.map((raw, index) => decodeJpegFrame(raw, `Foto wajah ${index + 1}`));
  const turnBuffers = turnRaw.map((raw, index) => decodeJpegFrame(raw, `Foto toleh ${index + 1}`));
  const engine = getFaceEngine();

  const fronts: LiveCaptureResult['fronts'] = [];
  for (const [index, buffer] of frontBuffers.entries()) {
    const analysis = await engine.analyze(buffer);
    const label = expectedFronts > 1 ? `foto depan ${index + 1}` : 'foto depan';
    requireSingleFace(analysis, label);
    if (analysis.faceWidthRatio < FACE_THRESHOLDS.minFaceWidthRatio) throw new FaceVerificationError('Wajah terlalu jauh dari kamera. Dekatkan wajah Anda.', 'FACE_TOO_SMALL');
    if (Math.abs(analysis.yaw) > FACE_THRESHOLDS.frontalMaxYaw) throw new FaceVerificationError(`Wajah pada ${label} harus menghadap lurus ke kamera.`, 'NOT_FRONTAL');
    if (analysis.liveScore < FACE_THRESHOLDS.live) {
      throw new FaceVerificationError('Wajah terdeteksi sebagai foto/layar, bukan wajah langsung. Gunakan wajah asli dengan cahaya cukup.', 'SPOOF', { liveScore: analysis.liveScore });
    }
    fronts.push(analysis);
  }

  for (const [index, buffer] of turnBuffers.entries()) {
    const analysis = await engine.analyze(buffer);
    requireSingleFace(analysis, `foto toleh ${index + 1}`);
    const step = steps[index];
    const ok = step === 'TURN_LEFT' ? analysis.yaw >= FACE_THRESHOLDS.turnMinYaw : analysis.yaw <= -FACE_THRESHOLDS.turnMinYaw;
    if (!ok) throw new FaceVerificationError(`Gerakan toleh ${step === 'TURN_LEFT' ? 'ke kiri' : 'ke kanan'} tidak terdeteksi. Ikuti petunjuk di layar.`, 'CHALLENGE_FAILED');
    if (cosineSimilarity(analysis.embedding, fronts[0].embedding) < FACE_THRESHOLDS.sameSession) {
      throw new FaceVerificationError('Wajah berganti selama verifikasi. Ulangi dari awal.', 'FACE_CHANGED');
    }
  }
  return { fronts, frontBuffers, liveScore: Math.min(...fronts.map((front) => front.liveScore)) };
}

/** Kemiripan tertinggi terhadap embedding terdaftar. */
export function bestMatch(embedding: ArrayLike<number>, enrolled: number[][]): number {
  return enrolled.reduce((best, vector) => Math.max(best, cosineSimilarity(embedding, vector)), -1);
}

export async function activeEmbeddings(db: SqlExecutor, employeeId: string): Promise<{ enrollmentId: string; embeddings: number[][] } | null> {
  const { rows } = await db.query<{ id: string; embeddings_enc: string | null }>(
    "SELECT id, embeddings_enc FROM hck_face_enrollments WHERE employee_id = $1 AND status = 'AKTIF' ORDER BY decided_at DESC NULLS LAST LIMIT 1",
    [employeeId]
  );
  if (!rows[0]?.embeddings_enc) return null;
  return { enrollmentId: rows[0].id, embeddings: decryptEmbeddings(rows[0].embeddings_enc) };
}

/** Wajah pegawai LAIN yang mirip (cegah titip absen / satu orang mendaftarkan wajah untuk akun lain). */
export async function findDuplicateFace(db: SqlExecutor, employeeId: string, embeddings: ArrayLike<number>[]) {
  const { rows } = await db.query<{ employee_id: string; embeddings_enc: string }>(
    "SELECT employee_id, embeddings_enc FROM hck_face_enrollments WHERE status = 'AKTIF' AND employee_id <> $1 AND embeddings_enc IS NOT NULL",
    [employeeId]
  );
  let best: { employeeId: string; score: number } | null = null;
  for (const row of rows) {
    let stored: number[][];
    try {
      stored = decryptEmbeddings(row.embeddings_enc);
    } catch {
      continue;
    }
    const score = Math.max(...embeddings.map((embedding) => bestMatch(embedding, stored)));
    if (score >= FACE_THRESHOLDS.match && (!best || score > best.score)) best = { employeeId: row.employee_id, score };
  }
  return best;
}

// ---------------------------------------------------------------- foto bukti (≤200 KB, tanpa metadata EXIF/GPS)
export async function compressAttendancePhoto(buffer: Buffer): Promise<Buffer> {
  for (const side of [720, 560, 420]) {
    for (const quality of [80, 70, 60, 50, 40]) {
      const output = await sharp(buffer).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
      if (output.length <= PHOTO_MAX_BYTES) return output;
    }
  }
  return sharp(buffer).rotate().resize({ width: 320, height: 320, fit: 'inside' }).jpeg({ quality: 40 }).toBuffer();
}

// ---------------------------------------------------------------- log percobaan
export async function logFaceAttempt(
  db: SqlExecutor,
  entry: { employeeId: string; userId: string; purpose: FacePurpose; date: string; success: boolean; reason?: string; matchScore?: number; liveScore?: number }
): Promise<void> {
  await db.query(
    `INSERT INTO hck_face_verifications (id, employee_id, user_id, purpose, attendance_date, success, reason, match_score, live_score, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
    [makeId('fv'), entry.employeeId, entry.userId, entry.purpose, entry.date, entry.success, entry.reason ?? null, entry.matchScore ?? null, entry.liveScore ?? null]
  );
}

export async function failedAttemptsToday(db: SqlExecutor, employeeId: string, date: string, purpose: FacePurpose): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM hck_face_verifications WHERE employee_id = $1 AND attendance_date = $2 AND purpose = $3 AND success = false',
    [employeeId, date, purpose]
  );
  return Number(rows[0]?.count || 0);
}
