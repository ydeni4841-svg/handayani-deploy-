import crypto from 'node:crypto';
import { deviceKey, hashOneTimeCode, oneTimeCodeMatches, readSecurityRecord, updateSecurityRecord } from './security.ts';
import type { VerificationPurpose } from './email.ts';

/**
 * Kode verifikasi sekali pakai lewat email (MFA login, verifikasi email pendaftaran, konfirmasi email baru).
 * Disimpan di hck_security_records (atomik, berlaku lintas instance). Yang disimpan hanya HMAC kode.
 */

const KIND = 'EMAIL_CHALLENGE';
export const CHALLENGE_TTL_MINUTES: Record<VerificationPurpose, number> = { MFA: 5, REGISTER: 15, CHANGE_EMAIL: 15 };
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_RESENDS = 5;
export const RESEND_INTERVAL_MS = 30_000;

export interface ChallengeData extends Record<string, unknown> {
  userId: string;
  purpose: VerificationPurpose;
  /** Tujuan kode (email akun, atau email BARU untuk CHANGE_EMAIL). */
  email: string;
  codeHash: string;
  attempts: number;
  resends: number;
  lastSentAt: number;
  /** MFA: pilihan "ingat saya" dari form login. */
  rememberMe?: boolean;
}

const newCode = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');

/** ID tantangan acak untuk MFA/pendaftaran; ganti email memakai ID tetap per pengguna (satu permintaan aktif). */
export const emailChangeChallengeId = (userId: string) => `email-change:${userId}`;

export async function createChallenge(
  input: { userId: string; purpose: VerificationPurpose; email: string; rememberMe?: boolean; challengeId?: string }
): Promise<{ challengeId: string; code: string; expiresAt: number }> {
  const challengeId = input.challengeId ?? crypto.randomBytes(24).toString('base64url');
  const code = newCode();
  const expiresAt = await updateSecurityRecord<number>(KIND, challengeId, (_current, now) => {
    const data: ChallengeData = {
      userId: input.userId, purpose: input.purpose, email: input.email.toLowerCase(), codeHash: hashOneTimeCode(code),
      attempts: 0, resends: 0, lastSentAt: now, ...(input.rememberMe !== undefined ? { rememberMe: input.rememberMe } : {}),
    };
    const expiry = now + CHALLENGE_TTL_MINUTES[input.purpose] * 60_000;
    return { next: { data, expiresAt: expiry }, result: expiry };
  });
  return { challengeId, code, expiresAt };
}

export async function readChallenge(challengeId: string, purpose: VerificationPurpose): Promise<ChallengeData | null> {
  if (!challengeId || challengeId.length > 128) return null;
  const record = await readSecurityRecord(KIND, challengeId);
  const data = record?.data as ChallengeData | undefined;
  return data && data.purpose === purpose ? data : null;
}

export type VerifyOutcome =
  | { ok: true; data: ChallengeData }
  | { ok: false; reason: 'NOT_FOUND' | 'WRONG_CODE' | 'TOO_MANY_ATTEMPTS'; attemptsLeft?: number; data?: ChallengeData };

/** Verifikasi atomik: kode benar → tantangan dihapus (sekali pakai); salah 5x → tantangan dihapus. */
export async function verifyChallenge(challengeId: string, purpose: VerificationPurpose, code: string): Promise<VerifyOutcome> {
  if (!challengeId || challengeId.length > 128 || !/^\d{6}$/.test(code.trim())) {
    const existing = await readChallenge(challengeId, purpose);
    if (!existing) return { ok: false, reason: 'NOT_FOUND' };
  }
  return updateSecurityRecord<VerifyOutcome>(KIND, challengeId, (current) => {
    const data = current?.data as ChallengeData | undefined;
    if (!data || data.purpose !== purpose) return { next: undefined, result: { ok: false, reason: 'NOT_FOUND' } };
    if (/^\d{6}$/.test(code.trim()) && oneTimeCodeMatches(code, data.codeHash)) return { next: null, result: { ok: true, data } };
    const attempts = data.attempts + 1;
    if (attempts >= MAX_CODE_ATTEMPTS) return { next: null, result: { ok: false, reason: 'TOO_MANY_ATTEMPTS', data } };
    return {
      next: { data: { ...data, attempts }, expiresAt: current!.expiresAt },
      result: { ok: false, reason: 'WRONG_CODE', attemptsLeft: MAX_CODE_ATTEMPTS - attempts, data },
    };
  });
}

export type ResendOutcome =
  | { ok: true; code: string; data: ChallengeData; expiresAt: number }
  | { ok: false; reason: 'NOT_FOUND' | 'TOO_SOON' | 'TOO_MANY_RESENDS'; retryAfterSec?: number };

/** Kode baru untuk tantangan yang sama (kode lama tidak berlaku lagi); jeda 30 detik, maks. 5 kali. */
export async function resendChallenge(challengeId: string, purpose: VerificationPurpose): Promise<ResendOutcome> {
  if (!challengeId || challengeId.length > 128) return { ok: false, reason: 'NOT_FOUND' };
  const code = newCode();
  return updateSecurityRecord<ResendOutcome>(KIND, challengeId, (current, now) => {
    const data = current?.data as ChallengeData | undefined;
    if (!data || data.purpose !== purpose) return { next: undefined, result: { ok: false, reason: 'NOT_FOUND' } };
    if (data.resends >= MAX_RESENDS) return { next: undefined, result: { ok: false, reason: 'TOO_MANY_RESENDS' } };
    const wait = data.lastSentAt + RESEND_INTERVAL_MS - now;
    if (wait > 0) return { next: undefined, result: { ok: false, reason: 'TOO_SOON', retryAfterSec: Math.ceil(wait / 1000) } };
    const expiresAt = now + CHALLENGE_TTL_MINUTES[purpose] * 60_000;
    const next: ChallengeData = { ...data, codeHash: hashOneTimeCode(code), attempts: 0, resends: data.resends + 1, lastSentAt: now };
    return { next: { data: next, expiresAt }, result: { ok: true, code, data: next, expiresAt } };
  });
}

export async function deleteChallenge(challengeId: string): Promise<void> {
  await updateSecurityRecord(KIND, challengeId, () => ({ next: null, result: undefined }));
}

// ---------------------------------------------------------------- Perangkat tepercaya (lewati MFA 30 hari)
const TRUSTED_KIND = 'TRUSTED_DEVICE';
const KNOWN_KIND = 'KNOWN_DEVICE';
export const TRUSTED_DEVICE_DAYS = 30;

export async function trustDevice(userId: string, deviceId: string): Promise<void> {
  await updateSecurityRecord(TRUSTED_KIND, deviceKey(userId, deviceId), (_current, now) => ({
    next: { data: { trustedAt: now }, expiresAt: now + TRUSTED_DEVICE_DAYS * 86_400_000 },
    result: undefined,
  }));
}

/** Perangkat tepercaya, kecuali dipercaya SEBELUM sesi dicabut (ganti/reset password → semua perangkat wajib MFA lagi). */
export async function isTrustedDevice(userId: string, deviceId: string, sessionsValidAfter?: string): Promise<boolean> {
  const record = await readSecurityRecord(TRUSTED_KIND, deviceKey(userId, deviceId));
  const trustedAt = Number(record?.data.trustedAt ?? 0);
  if (!trustedAt) return false;
  const revokedAt = sessionsValidAfter ? Date.parse(sessionsValidAfter) : 0;
  return !(Number.isFinite(revokedAt) && trustedAt < revokedAt);
}

/** Catat perangkat yang dipakai login; true bila perangkat ini BARU untuk pengguna tersebut. */
export async function rememberLoginDevice(userId: string, deviceId: string): Promise<boolean> {
  return updateSecurityRecord<boolean>(KNOWN_KIND, deviceKey(userId, deviceId), (current, now) => ({
    next: { data: { firstSeenAt: Number(current?.data.firstSeenAt ?? now), lastSeenAt: now }, expiresAt: now + 365 * 86_400_000 },
    result: !current,
  }));
}

/** Sembunyikan sebagian email untuk ditampilkan (mis. d***h@gmail.com). */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  const visible = local.length <= 2 ? local[0] ?? '' : `${local[0]}${'*'.repeat(Math.min(6, local.length - 2))}${local[local.length - 1]}`;
  return `${visible}@${domain}`;
}
