import type { Request, Response, Router } from 'express';
import { HttpError, handle } from './http.ts';
import { dbStore } from '../store.ts';
import {
  MAX_ACCOUNT_LOGIN_FAILURES,
  clearLoginFailure,
  consumePublicRateLimit,
  ensureDeviceId,
  getClientIp,
  recordLoginFailure,
  requireAuth,
  rotateUserSessions,
  startLoginSession,
  type AuthedRequest,
} from '../security.ts';
import { canDeliverEmail, sendEmailChangeNotice, sendVerificationCodeEmail, type VerificationPurpose } from '../email.ts';
import {
  CHALLENGE_TTL_MINUTES,
  createChallenge,
  deleteChallenge,
  emailChangeChallengeId,
  isTrustedDevice,
  maskEmail,
  readChallenge,
  rememberLoginDevice,
  resendChallenge,
  trustDevice,
  verifyChallenge,
} from '../auth-challenges.ts';
import { raiseSecurityAlert, trackFailedLoginForSurge } from '../security-alerts.ts';
import { toSafeUser } from '../presenters.ts';
import { findUserById, hasConflictingAccount, insertAudit, lockUserById } from '../repositories/accounts.ts';
import type { UserAccount } from '../../src/shared/types.ts';

/**
 * Verifikasi 2 langkah (MFA kode email) untuk Admin & Pegawai, verifikasi email pendaftaran konsumen,
 * dan konfirmasi email baru (audit SEC-006 / SEC-013 / SEC-014).
 *
 * Kontrak API:
 *   POST /auth/login → 200 { user } (selesai) | 202 { mfaRequired, challengeId, emailHint, expiresInMinutes }
 *                     | 202 { requiresEmailVerification, challengeId, emailHint, expiresInMinutes }
 *   POST /auth/mfa/verify { challengeId, code, trustDevice? } → 200 { user } | 400 kedaluwarsa | 401 kode salah | 429
 *   POST /auth/mfa/resend { challengeId } → 200 { expiresInMinutes } | 400 | 429
 *   POST /auth/verify-email { challengeId, code } → 200 { user } (langsung masuk)
 *   POST /auth/verify-email/resend { challengeId }
 *   POST /profile/email/verify { code } → 200 { user } · POST /profile/email/resend · DELETE /profile/email/pending
 */

export const MFA_ROLES = new Set(['ADMIN', 'PEGAWAI']);

const ERRORS = {
  expired: 'Kode sudah kedaluwarsa atau tidak berlaku lagi. Silakan ulangi dari awal.',
  emailUnavailable: 'Layanan email belum dikonfigurasi sehingga kode verifikasi tidak dapat dikirim. Hubungi administrator.',
  sendFailed: 'Kode verifikasi gagal dikirim. Silakan coba lagi beberapa saat lagi.',
};

/** Batas pengiriman kode per pengguna (anti-spam email): 8 kode / 15 menit. */
async function assertSendQuota(userId: string): Promise<void> {
  const quota = await consumePublicRateLimit(`otp-send:${userId}`, 8, 15 * 60_000);
  if (!quota.allowed) throw new HttpError(429, `Terlalu banyak permintaan kode. Coba lagi dalam ${quota.retryAfterSec} detik.`);
}

async function sendCode(to: string, code: string, purpose: VerificationPurpose): Promise<void> {
  try {
    await sendVerificationCodeEmail(to, code, purpose, CHALLENGE_TTL_MINUTES[purpose]);
  } catch (error) {
    console.error('[VerificationEmailError]', purpose, error instanceof Error ? error.message : error);
    throw new HttpError(502, ERRORS.sendFailed);
  }
}

/**
 * Langkah akhir semua jalur masuk: terbitkan sesi, audit LOGIN, catat perangkat, dan alert bila Admin
 * masuk dari perangkat baru.
 */
export async function completeLogin(
  req: Request,
  res: Response,
  user: UserAccount,
  options: { rememberMe: boolean; method: 'PASSWORD' | 'PASSWORD+MFA' | 'GOOGLE' | 'EMAIL_VERIFICATION' | 'PASSWORD+TRUSTED_DEVICE' }
): Promise<void> {
  const ip = getClientIp(req);
  const deviceId = ensureDeviceId(req, res);
  await dbStore.withSql(({ db }) => insertAudit(db, {
    actorUserId: user.id, actorName: user.name, actorRole: user.role, action: 'LOGIN', entity: 'UserAccount', entityId: user.id,
    ipAddress: ip, afterData: { method: options.method },
  }));
  const newDevice = await rememberLoginDevice(user.id, deviceId);
  if (newDevice && user.role === 'ADMIN') {
    raiseSecurityAlert({
      kind: 'ADMIN_NEW_DEVICE',
      title: 'Login Admin dari perangkat baru',
      message: `Akun Admin ${user.name} (${user.email}) baru saja masuk dari perangkat/browser yang belum pernah dipakai.`,
      details: [`IP: ${ip}`, `Perangkat: ${String(req.headers['user-agent'] || '-').slice(0, 160)}`, `Metode: ${options.method}`,
        `Waktu: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`, 'Jika ini bukan Anda, segera ganti password.'],
      onlyUserIds: [user.id],
    });
  }
  // Regenerasi Session ID tepat setelah login berhasil (sesi lama di browser ini dihapus).
  startLoginSession(req, res, { userId: user.id, role: user.role, email: user.email, name: user.name }, options.rememberMe);
}

/** Setelah password benar: putuskan apakah perlu verifikasi email (konsumen) atau MFA (Admin/Pegawai). */
export async function continuePasswordLogin(req: Request, res: Response, user: UserAccount, rememberMe: boolean): Promise<void> {
  if (user.emailVerified === false) {
    if (!canDeliverEmail()) throw new HttpError(503, ERRORS.emailUnavailable);
    await assertSendQuota(user.id);
    const challenge = await createChallenge({ userId: user.id, purpose: 'REGISTER', email: user.email });
    await sendCode(user.email, challenge.code, 'REGISTER');
    res.status(202).json({
      requiresEmailVerification: true, challengeId: challenge.challengeId, emailHint: maskEmail(user.email),
      expiresInMinutes: CHALLENGE_TTL_MINUTES.REGISTER,
    });
    return;
  }
  if (MFA_ROLES.has(user.role)) {
    const deviceId = ensureDeviceId(req, res);
    if (await isTrustedDevice(user.id, deviceId, user.sessionsValidAfter)) {
      await clearLoginFailure(`account:${user.id}`);
      await completeLogin(req, res, user, { rememberMe, method: 'PASSWORD+TRUSTED_DEVICE' });
      res.json({ user: toSafeUser(user) });
      return;
    }
    if (!canDeliverEmail()) throw new HttpError(503, ERRORS.emailUnavailable);
    await assertSendQuota(user.id);
    const challenge = await createChallenge({ userId: user.id, purpose: 'MFA', email: user.email, rememberMe });
    await sendCode(user.email, challenge.code, 'MFA');
    res.status(202).json({
      mfaRequired: true, challengeId: challenge.challengeId, emailHint: maskEmail(user.email), expiresInMinutes: CHALLENGE_TTL_MINUTES.MFA,
    });
    return;
  }
  await clearLoginFailure(`account:${user.id}`);
  await completeLogin(req, res, user, { rememberMe, method: 'PASSWORD' });
  res.json({ user: toSafeUser(user) });
}

/** Mulai verifikasi email untuk akun baru (pendaftaran mandiri). */
export async function startRegistrationVerification(user: UserAccount): Promise<{ challengeId: string; emailHint: string; expiresInMinutes: number; sent: boolean }> {
  const challenge = await createChallenge({ userId: user.id, purpose: 'REGISTER', email: user.email });
  let sent = true;
  try {
    await sendVerificationCodeEmail(user.email, challenge.code, 'REGISTER', CHALLENGE_TTL_MINUTES.REGISTER);
  } catch (error) {
    sent = false; // akun tetap dibuat; pengguna bisa meminta kirim ulang
    console.error('[VerificationEmailError] REGISTER', error instanceof Error ? error.message : error);
  }
  return { challengeId: challenge.challengeId, emailHint: maskEmail(user.email), expiresInMinutes: CHALLENGE_TTL_MINUTES.REGISTER, sent };
}

/** Minta ganti email: email lama tetap berlaku; kode ke email baru; pemberitahuan ke email lama. */
export async function requestEmailChange(user: Pick<UserAccount, 'id' | 'email'>, newEmail: string): Promise<{ emailHint: string; expiresInMinutes: number }> {
  if (!canDeliverEmail()) throw new HttpError(503, ERRORS.emailUnavailable);
  await assertSendQuota(user.id);
  const challenge = await createChallenge({ userId: user.id, purpose: 'CHANGE_EMAIL', email: newEmail, challengeId: emailChangeChallengeId(user.id) });
  await sendCode(newEmail, challenge.code, 'CHANGE_EMAIL');
  void sendEmailChangeNotice(user.email, newEmail, 'REQUESTED').catch((error) => console.error('[EmailNoticeError]', error instanceof Error ? error.message : error));
  return { emailHint: maskEmail(newEmail), expiresInMinutes: CHALLENGE_TTL_MINUTES.CHANGE_EMAIL };
}

/** Kode MFA/pendaftaran salah: hitung ke kunci akun + lonjakan; alert bila akun baru saja terkunci. */
async function recordCodeFailure(req: Request, userId: string, purpose: VerificationPurpose): Promise<void> {
  const ip = getClientIp(req);
  const locked = await recordLoginFailure(`account:${userId}`, MAX_ACCOUNT_LOGIN_FAILURES);
  const user = await dbStore.withSql(({ db }) => findUserById(db, userId));
  if (user) {
    await dbStore.withSql(({ db }) => insertAudit(db, {
      actorUserId: user.id, actorName: user.name, actorRole: user.role, action: locked ? 'ACCOUNT_LOCKED' : `${purpose}_CODE_FAILED`,
      entity: 'UserAccount', entityId: user.id, ipAddress: ip, afterData: locked ? { lockedMinutes: 15, reason: 'kode verifikasi salah berulang' } : null,
    }));
    if (locked) raiseAccountLockedAlert(user, ip);
  }
  await trackFailedLoginForSurge(ip);
}

export function raiseAccountLockedAlert(user: Pick<UserAccount, 'name' | 'email' | 'role'>, ip: string): void {
  raiseSecurityAlert({
    kind: 'ACCOUNT_LOCKED',
    title: 'Akun terkunci karena login gagal berulang',
    message: `Akun ${user.name} (${user.email}, ${user.role}) dikunci 15 menit setelah ${MAX_ACCOUNT_LOGIN_FAILURES} percobaan masuk gagal.`,
    details: [`IP terakhir: ${ip}`, `Waktu: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`],
    throttleKey: `locked:${user.email}`,
    throttleMs: 15 * 60_000,
  });
}

const codeError = (outcome: Awaited<ReturnType<typeof verifyChallenge>>) => {
  if (outcome.ok) return null;
  if (outcome.reason === 'NOT_FOUND') return new HttpError(400, ERRORS.expired);
  if (outcome.reason === 'TOO_MANY_ATTEMPTS') return new HttpError(401, 'Kode salah terlalu banyak. Silakan ulangi proses masuk untuk mendapatkan kode baru.');
  return new HttpError(401, `Kode verifikasi salah. Sisa percobaan: ${outcome.attemptsLeft}.`);
};

const resendError = (outcome: Awaited<ReturnType<typeof resendChallenge>>) => {
  if (outcome.ok) return null;
  if (outcome.reason === 'NOT_FOUND') return new HttpError(400, ERRORS.expired);
  if (outcome.reason === 'TOO_SOON') return new HttpError(429, `Tunggu ${outcome.retryAfterSec} detik sebelum meminta kode baru.`);
  return new HttpError(429, 'Batas kirim ulang kode tercapai. Silakan ulangi proses dari awal.');
};

async function ipGate(req: Request, scope: string): Promise<void> {
  const gate = await consumePublicRateLimit(`${scope}:${getClientIp(req)}`, 30, 15 * 60_000);
  if (!gate.allowed) throw new HttpError(429, 'Terlalu banyak percobaan verifikasi. Silakan coba lagi nanti.');
}

const stringField = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function registerAuthVerificationRoutes(router: Router): void {
  // ---------------------------------------------------------------- MFA login (Admin & Pegawai)
  router.post('/auth/mfa/verify', handle(async (req, res) => {
    await ipGate(req, 'mfa-verify');
    const challengeId = stringField(req.body?.challengeId);
    const code = stringField(req.body?.code);
    const pending = await readChallenge(challengeId, 'MFA');
    if (!pending) throw new HttpError(400, ERRORS.expired);
    const outcome = await verifyChallenge(challengeId, 'MFA', code);
    if (!outcome.ok) {
      await recordCodeFailure(req, pending.userId, 'MFA');
      throw codeError(outcome)!;
    }
    const user = await dbStore.withSql(({ db }) => findUserById(db, outcome.data.userId));
    if (!user || !user.isActive || user.email.toLowerCase() !== outcome.data.email) throw new HttpError(400, ERRORS.expired);
    await clearLoginFailure(`account:${user.id}`);
    if (req.body?.trustDevice === true) await trustDevice(user.id, ensureDeviceId(req, res));
    const rememberMe = outcome.data.rememberMe === true;
    await completeLogin(req, res, user, { rememberMe, method: 'PASSWORD+MFA' });
    res.json({ user: toSafeUser(user) });
  }));

  router.post('/auth/mfa/resend', handle(async (req, res) => {
    await ipGate(req, 'mfa-resend');
    const challengeId = stringField(req.body?.challengeId);
    const outcome = await resendChallenge(challengeId, 'MFA');
    if (!outcome.ok) throw resendError(outcome)!;
    await sendCode(outcome.data.email, outcome.code, 'MFA');
    res.json({ expiresInMinutes: CHALLENGE_TTL_MINUTES.MFA, emailHint: maskEmail(outcome.data.email) });
  }));

  // ---------------------------------------------------------------- Verifikasi email pendaftaran
  router.post('/auth/verify-email', handle(async (req, res) => {
    await ipGate(req, 'verify-email');
    const challengeId = stringField(req.body?.challengeId);
    const code = stringField(req.body?.code);
    const pending = await readChallenge(challengeId, 'REGISTER');
    if (!pending) throw new HttpError(400, ERRORS.expired);
    const outcome = await verifyChallenge(challengeId, 'REGISTER', code);
    if (!outcome.ok) {
      await recordCodeFailure(req, pending.userId, 'REGISTER');
      throw codeError(outcome)!;
    }
    const user = await dbStore.withSql(async (ctx) => ctx.transaction(async (tx) => {
      const current = await lockUserById(tx, outcome.data.userId);
      if (!current || current.email.toLowerCase() !== outcome.data.email) throw new HttpError(400, ERRORS.expired);
      await tx.query('UPDATE hck_users SET email_verified = true, updated_at = $2 WHERE id = $1', [current.id, new Date().toISOString()]);
      await insertAudit(tx, {
        actorUserId: current.id, actorName: current.name, actorRole: current.role, action: 'VERIFY_EMAIL', entity: 'UserAccount',
        entityId: current.id, ipAddress: getClientIp(req), afterData: { email: current.email },
      });
      return { ...current, emailVerified: true };
    }));
    if (!user.isActive) throw new HttpError(403, 'Akun Anda dinonaktifkan. Hubungi Administrator.');
    await completeLogin(req, res, user, { rememberMe: false, method: 'EMAIL_VERIFICATION' });
    res.json({ user: toSafeUser(user) });
  }));

  router.post('/auth/verify-email/resend', handle(async (req, res) => {
    await ipGate(req, 'verify-email-resend');
    const outcome = await resendChallenge(stringField(req.body?.challengeId), 'REGISTER');
    if (!outcome.ok) throw resendError(outcome)!;
    await sendCode(outcome.data.email, outcome.code, 'REGISTER');
    res.json({ expiresInMinutes: CHALLENGE_TTL_MINUTES.REGISTER, emailHint: maskEmail(outcome.data.email) });
  }));

  // ---------------------------------------------------------------- Konfirmasi email baru (Profil Saya)
  router.post('/profile/email/verify', requireAuth, handle(async (req: AuthedRequest, res) => {
    const userId = req.session!.userId;
    const challengeId = emailChangeChallengeId(userId);
    const pending = await readChallenge(challengeId, 'CHANGE_EMAIL');
    if (!pending) throw new HttpError(400, 'Tidak ada permintaan ganti email yang aktif atau kodenya sudah kedaluwarsa. Ajukan ulang dari Profil Saya.');
    const outcome = await verifyChallenge(challengeId, 'CHANGE_EMAIL', stringField(req.body?.code));
    if (!outcome.ok) throw codeError(outcome)!;
    const now = new Date().toISOString();
    const result = await dbStore.withSql(async (ctx) => ctx.transaction(async (tx) => {
      const current = await lockUserById(tx, userId);
      if (!current || (current.pendingEmail || '').toLowerCase() !== outcome.data.email) throw new HttpError(400, 'Permintaan ganti email sudah dibatalkan atau diganti.');
      const newEmail = outcome.data.email;
      if (await hasConflictingAccount(tx, { email: newEmail, excludeUserId: current.id })) throw new HttpError(409, 'Email sudah digunakan akun lain.');
      // Sesi lain dicabut: email adalah identitas login & pemulihan password.
      await tx.query(
        `UPDATE hck_users SET email = $2, pending_email = NULL, email_verified = true, sessions_valid_after = $3, updated_at = $3,
           username = CASE WHEN lower(username) = lower($4) THEN $2 ELSE username END
         WHERE id = $1`,
        [current.id, newEmail, now, current.email]
      );
      await tx.query('UPDATE hck_employees SET email = $2, updated_at = $3 WHERE user_id = $1', [current.id, newEmail, now]);
      await tx.query('UPDATE hck_customers SET email = $2, updated_at = $3 WHERE user_id = $1 AND deleted_at IS NULL', [current.id, newEmail, now]);
      await tx.query("DELETE FROM hck_security_records WHERE kind = 'PASSWORD_RESET' AND id = ANY($1::text[])",
        [[`PASSWORD_RESET:${current.email.toLowerCase()}`, `PASSWORD_RESET:${newEmail}`]]);
      await insertAudit(tx, {
        actorUserId: current.id, actorName: current.name, actorRole: current.role, action: 'CHANGE_EMAIL_VERIFIED', entity: 'UserAccount',
        entityId: current.id, ipAddress: getClientIp(req), beforeData: { email: current.email }, afterData: { email: newEmail },
      });
      return { oldEmail: current.email, user: (await findUserById(tx, current.id))! };
    }));
    void sendEmailChangeNotice(result.oldEmail, result.user.email, 'COMPLETED').catch((error) => console.error('[EmailNoticeError]', error instanceof Error ? error.message : error));
    // Perangkat ini tetap masuk dengan sesi baru (sesi lama sudah dicabut).
    rotateUserSessions(req, res, { userId: result.user.id, role: result.user.role, email: result.user.email, name: result.user.name });
    res.json({ user: toSafeUser(result.user) });
  }));

  router.post('/profile/email/resend', requireAuth, handle(async (req: AuthedRequest, res) => {
    const outcome = await resendChallenge(emailChangeChallengeId(req.session!.userId), 'CHANGE_EMAIL');
    if (!outcome.ok) throw resendError(outcome)!;
    await sendCode(outcome.data.email, outcome.code, 'CHANGE_EMAIL');
    res.json({ expiresInMinutes: CHALLENGE_TTL_MINUTES.CHANGE_EMAIL, emailHint: maskEmail(outcome.data.email) });
  }));

  router.delete('/profile/email/pending', requireAuth, handle(async (req: AuthedRequest, res) => {
    const userId = req.session!.userId;
    await deleteChallenge(emailChangeChallengeId(userId));
    const user = await dbStore.withSql(async ({ db }) => {
      await db.query('UPDATE hck_users SET pending_email = NULL, updated_at = $2 WHERE id = $1', [userId, new Date().toISOString()]);
      return findUserById(db, userId);
    });
    res.json({ user: user ? toSafeUser(user) : null });
  }));
}
