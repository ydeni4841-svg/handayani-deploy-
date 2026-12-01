import crypto from 'node:crypto';
import { raiseSecurityAlert } from '../security-alerts.ts';
import type { RequestHandler, Router } from 'express';
import { HttpError, auditFor, handle } from './http.ts';
import { dbStore, makeId } from '../store.ts';
import {
  checkLoginRateLimit,
  clearLoginFailure,
  clearResetToken,
  clearSessionCookie,
  configureSessionUserLookup,
  consumePublicRateLimit,
  createResetToken,
  extractSession,
  getClientIp,
  hashPassword,
  recordLoginFailure,
  MAX_ACCOUNT_LOGIN_FAILURES,
  requireAuth,
  requireRole,
  rotateUserSessions,
  endSession,
  verifyFirebaseIdToken,
  verifyPassword,
  verifyResetToken,
} from '../security.ts';
import { sessionStore } from '../session-store.ts';
import { EmailConfigurationError, canDeliverEmail, isEmailConfigured, sendPasswordResetEmail } from '../email.ts';
import { completeLogin, continuePasswordLogin, raiseAccountLockedAlert, requestEmailChange, startRegistrationVerification } from './auth-verification.ts';
import { trackFailedLoginForSurge } from '../security-alerts.ts';
import { toSafeUser } from '../presenters.ts';
import { passwordPolicyError } from '../../src/shared/passwordPolicy.ts';
import {
  findCustomerByUserId,
  findEmployeeById,
  findEmployeeByUserId,
  findUserByEmail,
  findUserByFirebaseUid,
  findUserById,
  findUserByLoginIdentifier,
  getRolePermissions,
  hasConflictingAccount,
  insertAudit,
  insertConversation,
  insertCustomer,
  insertEmployee,
  insertUser,
  isAccountAvailableForAuthentication,
  isUsernameTaken,
  lockUserById,
} from '../repositories/accounts.ts';
import { resolveEffectivePermissions } from '../../src/shared/permissions.ts';
import { isEligiblePj } from '../../src/shared/domain.ts';
import { createUserAccountSchema, customerRegistrationSchema, loginSchema } from '../../src/shared/validation.ts';
import { normalizePhoneStrict } from '../../src/shared/identityNumbers.ts';
import type { ChatConversation, Customer, Employee, UserAccount } from '../../src/shared/types.ts';

/**
 * Tahap 1 migrasi SQL — Auth & akun.
 * Sumber kebenaran: tabel hck_users / hck_employees / hck_customers di PostgreSQL.
 * Setiap perubahan + audit ditulis dalam SATU transaksi.
 *
 * Kontrak API tidak berubah (path, payload, status code, bentuk respons) agar frontend tetap kompatibel.
 */

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Hash acak untuk menyamakan waktu verifikasi login saat akun tidak ditemukan. */
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(18).toString('base64url'));

/** Pelanggaran UNIQUE di modul akun hanya mungkin terjadi pada username/email. */
const handleAccount = (fn: Parameters<typeof handle>[0]) => handle(fn, 'Username atau email sudah terdaftar.');

function getAdminBootstrapEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_BOOTSTRAP_EMAILS || '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

export interface AccountRouteDeps {
  requireAdminPermission: (...permissions: string[]) => RequestHandler[];
  requirePegawaiPermission: (permission: string) => RequestHandler;
}

export function registerAccountRoutes(router: Router, deps: AccountRouteDeps): void {
  // Status akun untuk SETIAP request terautentikasi dibaca dari SQL (berlaku lintas instance).
  configureSessionUserLookup((userId) =>
    dbStore.withSql(async ({ db }) => {
      const user = await findUserById(db, userId);
      if (!user) return null;
      return {
        role: user.role,
        isActive: await isAccountAvailableForAuthentication(db, user),
        sessionsValidAfter: user.sessionsValidAfter,
      };
    })
  );

  // ---------- Ketersediaan username ----------
  const checkUsername = (message: string) =>
    handleAccount(async (req, res) => {
      const username = String(req.body?.username || '').trim();
      if (username.length < 3 || username.length > 60 || !USERNAME_PATTERN.test(username)) {
        throw new HttpError(400, message);
      }
      const taken = await dbStore.withSql(({ db }) => isUsernameTaken(db, username));
      res.json({ available: !taken });
    });

  router.post('/auth/username-availability', async (req, res, next) => {
    let rateLimit: Awaited<ReturnType<typeof consumePublicRateLimit>>;
    try {
      rateLimit = await consumePublicRateLimit(`username-check:${getClientIp(req)}`, 30, 60_000);
    } catch (error) {
      return next(error);
    }
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSec || 60));
      return res.status(429).json({ error: 'Terlalu banyak pemeriksaan username. Silakan coba lagi nanti.' });
    }
    return checkUsername('Username minimal 3 karakter; gunakan huruf, angka, titik, garis bawah, atau strip.')(req, res, next);
  });

  router.post(
    '/admin/customers/accounts/check-username',
    requireAuth,
    ...deps.requireAdminPermission('manage_customers', 'manage_users'),
    checkUsername('Username minimal 3 karakter dan hanya boleh huruf, angka, titik, garis bawah, atau strip.')
  );

  // ---------- Pendaftaran mandiri konsumen ----------
  router.post('/auth/register', handleAccount(async (req, res) => {
    const ipAddress = getClientIp(req);
    const rateLimit = await consumePublicRateLimit(`registration:${ipAddress}`, 10, 15 * 60_000);
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSec || 900));
      throw new HttpError(429, 'Terlalu banyak pendaftaran dari jaringan ini. Silakan coba lagi nanti.');
    }
    const parsed = customerRegistrationSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data pendaftaran tidak valid.');
    // Audit SEC-013: akun baru wajib verifikasi email → tanpa layanan email pendaftaran tidak dapat diselesaikan.
    if (!canDeliverEmail()) throw new HttpError(503, 'Layanan email belum dikonfigurasi sehingga pendaftaran belum dapat diproses. Hubungi administrator.');

    const username = parsed.data.username.toLowerCase();
    const email = parsed.data.email.toLowerCase();
    const user = await dbStore.withSql(async (ctx) => {
      const created = await ctx.transaction(async (tx) => {
        if (await hasConflictingAccount(tx, { username, email })) {
          throw new HttpError(409, 'Username atau email sudah terdaftar.');
        }
        const employee = await findEmployeeById(tx, parsed.data.employeeId);
        if (!employee || !isEligiblePj(employee)) {
          throw new HttpError(400, 'Marketing pendamping tidak valid atau sudah tidak aktif.');
        }
        const now = new Date().toISOString();
        const account: UserAccount = {
          id: makeId('usr'),
          username,
          email,
          name: parsed.data.name,
          whatsappNumber: parsed.data.phone,
          role: 'KONSUMEN',
          isActive: true,
          passwordHash: hashPassword(parsed.data.password),
          // Belum bisa login sampai kode verifikasi di email dimasukkan.
          emailVerified: false,
          createdAt: now,
          updatedAt: now,
        };
        const customer: Customer = {
          id: makeId('cust'),
          userId: account.id,
          employeeId: employee.id,
          name: account.name,
          nik: '',
          phone: parsed.data.phone,
          email: account.email,
          address: '',
          occupation: parsed.data.employmentType === 'WIRASWASTA' ? 'Wiraswasta' : 'Karyawan Tetap/PNS',
          employmentType: parsed.data.employmentType,
          maritalStatus: parsed.data.maritalStatus,
          monthlyIncome: 0,
          familyInfo: '',
          leadSource: 'SELF_REGISTRATION',
          leadStatus: 'LEAD_BARU',
          notes: 'Akun dibuat melalui pendaftaran mandiri.',
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        const conversation: ChatConversation = {
          id: makeId('conv'),
          customerId: customer.id,
          employeeId: employee.id,
          customerName: customer.name,
          employeeName: employee.name,
          lastMessageAt: now,
          lastMessagePreview: 'Akun konsumen aktif. Silakan mulai konsultasi.',
        };
        await insertUser(tx, account);
        await insertCustomer(tx, customer);
        await insertConversation(tx, conversation);
        const audit = await insertAudit(tx, {
          actorUserId: account.id,
          actorName: account.name,
          actorRole: account.role,
          action: 'SELF_REGISTER_CUSTOMER',
          entity: 'UserAccount',
          entityId: account.id,
          ipAddress,
          afterData: { username: account.username, employeeId: employee.id },
        });
        return { account, customer, conversation, audit };
      });
      return created.account;
    });

    // Tidak ada sesi sampai email diverifikasi (POST /auth/verify-email → langsung masuk).
    const verification = await startRegistrationVerification(user);
    res.status(201).json({
      user: toSafeUser(user),
      requiresEmailVerification: true,
      challengeId: verification.challengeId,
      emailHint: verification.emailHint,
      expiresInMinutes: verification.expiresInMinutes,
      emailSent: verification.sent,
    });
  }));

  // ---------- Login username/email + password ----------
  router.post('/auth/login', handleAccount(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Input login tidak valid.');

    const ip = getClientIp(req);
    const rateKey = `${ip}:${parsed.data.identifier.toLowerCase()}`;
    const limit = await checkLoginRateLimit(rateKey);
    if (!limit.allowed) throw new HttpError(429, `Terlalu banyak percobaan gagal. Coba lagi dalam ${limit.retryAfterSec} detik.`);

    // Audit SEC-006: batas juga per AKUN (lintas IP dan variasi username/email), bukan hanya per IP+identifier.
    const target = await dbStore.withSql(({ db }) => findUserByLoginIdentifier(db, parsed.data.identifier));
    const accountKey = target ? `account:${target.id}` : null;
    // Akun tidak ada → tetap baca kunci (dummy) agar jumlah query & waktu respons sama (anti-enumerasi).
    const accountLimit = await checkLoginRateLimit(accountKey ?? `account-probe:${parsed.data.identifier.toLowerCase()}`);
    if (!accountLimit.allowed) throw new HttpError(429, `Terlalu banyak percobaan gagal. Coba lagi dalam ${accountLimit.retryAfterSec} detik.`);

    const outcome = await dbStore.withSql(async (ctx) => {
      const user = target;
      if (!user || !user.passwordHash) {
        // Audit SEC-005: tetap jalankan scrypt agar waktu respons akun tidak ada ≈ akun ada (anti-enumerasi).
        verifyPassword(parsed.data.password, DUMMY_PASSWORD_HASH);
        return { kind: 'invalid' as const };
      }
      if (!verifyPassword(parsed.data.password, user.passwordHash)) {
        return { kind: 'invalid' as const, user };
      }
      // Konsumen yang profilnya dihapus diperlakukan seperti kredensial salah (tidak membocorkan status).
      if (user.role === 'KONSUMEN' && !(await isAccountAvailableForAuthentication(ctx.db, user))) {
        return { kind: 'invalid' as const };
      }
      if (!user.isActive) return { kind: 'inactive' as const };
      return { kind: 'ok' as const, user };
    });

    if (outcome.kind === 'invalid') {
      await recordLoginFailure(rateKey);
      if ('user' in outcome && outcome.user && accountKey) {
        const failedUser = outcome.user;
        const locked = await recordLoginFailure(accountKey, MAX_ACCOUNT_LOGIN_FAILURES);
        // Audit SEC-014: percobaan gagal pada akun yang ada (dan penguncian) tercatat di audit log.
        await dbStore.withSql(({ db }) => insertAudit(db, {
          actorUserId: failedUser.id,
          actorName: failedUser.name,
          actorRole: failedUser.role,
          action: locked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          entity: 'UserAccount',
          entityId: failedUser.id,
          ipAddress: ip,
          afterData: locked ? { lockedMinutes: 15, reason: `${MAX_ACCOUNT_LOGIN_FAILURES} percobaan gagal` } : null,
        }));
        if (locked) raiseAccountLockedAlert(failedUser, ip);
      }
      await trackFailedLoginForSurge(ip);
      throw new HttpError(401, 'Username/email atau password salah.');
    }
    if (outcome.kind === 'inactive') throw new HttpError(403, 'Akun Anda dinonaktifkan. Hubungi Administrator.');

    await clearLoginFailure(rateKey);
    // Password benar → konsumen belum verifikasi email: kirim kode (202); Admin/Pegawai: MFA kode email (202)
    // kecuali perangkat tepercaya; selain itu sesi langsung terbit (200). Token hanya lewat cookie HttpOnly.
    await continuePasswordLogin(req, res, outcome.user, parsed.data.rememberMe);
  }));

  // ---------- Login Google (Firebase) ----------
  router.post('/auth/firebase', handleAccount(async (req, res) => {
    const { idToken } = (req.body || {}) as { idToken?: unknown };
    if (typeof idToken !== 'string' || !idToken || idToken.length > 8192) throw new HttpError(400, 'Token Firebase diperlukan.');
    let decoded: Awaited<ReturnType<typeof verifyFirebaseIdToken>>;
    try {
      decoded = await verifyFirebaseIdToken(idToken);
    } catch {
      throw new HttpError(401, 'Verifikasi token Google gagal.');
    }
    const email = (decoded.email || '').toLowerCase();
    if (!email || !decoded.email_verified) throw new HttpError(403, 'Email Google harus terverifikasi.');

    const user = await dbStore.withSql(async (ctx) => {
      let account = (await findUserByFirebaseUid(ctx.db, decoded.uid)) || (await findUserByEmail(ctx.db, email));
      if (!account) {
        // Bootstrap Admin pertama lewat Google hanya untuk email di env ADMIN_BOOTSTRAP_EMAILS.
        if (!getAdminBootstrapEmails().has(email)) {
          throw new HttpError(403, 'Akun Google Anda belum terdaftar di sistem perusahaan. Hubungi Admin untuk pembuatan akun.');
        }
        const now = new Date().toISOString();
        account = {
          id: makeId('usr'),
          username: email.split('@')[0],
          email,
          name: decoded.name || 'Administrator',
          role: 'ADMIN',
          isActive: true,
          firebaseUid: decoded.uid,
          createdAt: now,
          updatedAt: now,
        };
        await insertUser(ctx.db, account);
      }
      if (account.role === 'KONSUMEN' && !(await isAccountAvailableForAuthentication(ctx.db, account))) {
        throw new HttpError(401, 'Username/email atau password salah.');
      }
      if (!account.isActive) throw new HttpError(403, 'Akun dinonaktifkan oleh Administrator.');
      if (!account.firebaseUid) {
        await ctx.db.query('UPDATE hck_users SET firebase_uid = $2 WHERE id = $1 AND firebase_uid IS NULL', [account.id, decoded.uid]);
      }
      if (account.emailVerified === false) {
        // Audit SEC-013 (pre-hijacking): akun pendaftaran mandiri yang belum diverifikasi kini dibuktikan milik
        // pemilik email lewat Google. Password yang dibuat saat daftar (bisa jadi oleh pihak lain) dihapus;
        // pemilik dapat membuat password baru lewat "Lupa password".
        await ctx.db.query('UPDATE hck_users SET email_verified = true, password_hash = NULL, updated_at = $2 WHERE id = $1', [account.id, new Date().toISOString()]);
        await insertAudit(ctx.db, {
          actorUserId: account.id, actorName: account.name, actorRole: account.role, action: 'VERIFY_EMAIL_GOOGLE', entity: 'UserAccount',
          entityId: account.id, ipAddress: getClientIp(req), afterData: { passwordCleared: Boolean(account.passwordHash) },
        });
        account = { ...account, emailVerified: true, passwordHash: undefined };
      }
      return account;
    });
    // Login Google tidak memakai MFA kode email: kode akan dikirim ke kotak masuk yang sama dengan akun Google
    // yang baru saja dibuktikan, sehingga tidak menambah faktor baru. Keamanan tambahan mengikuti 2FA akun Google.
    await completeLogin(req, res, user, { rememberMe: false, method: 'GOOGLE' });
    res.json({ user: toSafeUser(user) });
  }));

  // ---------- Logout ----------
  router.post('/auth/logout', handleAccount(async (req, res) => {
    // Sesi dihapus dari penyimpanan server, sehingga salinan cookie yang dicuri ikut tidak berlaku.
    endSession(req, res);
    res.json({ ok: true });
  }));

  // ---------- Sesi saat ini ----------
  router.get('/auth/me', handleAccount(async (req, res) => {
    const session = await extractSession(req);
    if (!session) return res.json({ user: null, employee: null, customer: null });
    const result = await dbStore.withSql(async ({ db }) => {
      const user = await findUserById(db, session.userId);
      if (!user || !user.isActive) return null;
      const employee = await findEmployeeByUserId(db, user.id);
      const customer = await findCustomerByUserId(db, user.id);
      const permissions = resolveEffectivePermissions(
        user.role,
        await getRolePermissions(db, user.role),
        user.role === 'PEGAWAI' ? employee?.permissions : undefined
      );
      return { user, employee, customer: customer && !customer.deletedAt ? customer : null, permissions };
    });
    if (!result) {
      clearSessionCookie(res);
      return res.json({ user: null, employee: null, customer: null });
    }
    return res.json({ user: toSafeUser(result.user), employee: result.employee, customer: result.customer, permissions: result.permissions });
  }));

  // ---------- Profil akun sendiri ----------
  router.put('/profile/account', requireAuth, handleAccount(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const rawWhatsapp = typeof body.whatsappNumber === 'string' ? body.whatsappNumber.trim() : '';
    let whatsappNumber = '';
    if (rawWhatsapp) {
      const normalized = normalizePhoneStrict(rawWhatsapp);
      if (!normalized.ok) throw new HttpError(400, normalized.error);
      whatsappNumber = normalized.value;
    }
    if (name.length < 2 || name.length > 120) throw new HttpError(400, 'Nama lengkap wajib diisi (2–120 karakter).');
    if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new HttpError(400, 'Alamat email tidak valid.');
    if (nickname.length > 60 || whatsappNumber.length > 32) {
      throw new HttpError(400, 'Nama panggilan maksimal 60 karakter dan WhatsApp maksimal 32 karakter.');
    }
    const socialFields = ['tiktokUrl', 'instagramUrl', 'facebookUrl'] as const;
    for (const field of socialFields) {
      if (body[field] !== undefined && (typeof body[field] !== 'string' || (body[field] as string).trim().length > 256)) {
        throw new HttpError(400, 'Data media sosial maksimal 256 karakter.');
      }
    }

    let emailChangeRequested = false;
    const user = await dbStore.withSql(async (ctx) => {
      const changed = await ctx.transaction(async (tx) => {
        const current = await lockUserById(tx, req.session!.userId);
        if (!current) throw new HttpError(404, 'Akun pengguna tidak ditemukan.');
        if (current.role === 'KONSUMEN' && socialFields.some((field) => body[field] !== undefined)) {
          throw new HttpError(403, 'Data media sosial hanya tersedia untuk admin dan pegawai.');
        }
        // Audit SEC-013: email (identitas login & pemulihan password) baru berganti setelah kode di email BARU
        // dimasukkan (POST /profile/email/verify). Sampai saat itu email lama tetap berlaku.
        const emailChanged = email !== current.email.toLowerCase();
        if (emailChanged && await hasConflictingAccount(tx, { email, excludeUserId: current.id })) {
          throw new HttpError(409, 'Email sudah digunakan akun lain.');
        }
        if (emailChanged && !canDeliverEmail()) {
          throw new HttpError(503, 'Layanan email belum dikonfigurasi sehingga email baru tidak dapat diverifikasi. Hubungi administrator.');
        }
        emailChangeRequested = emailChanged;
        const pendingEmail = emailChanged ? email : current.pendingEmail ?? null;
        const now = new Date().toISOString();
        const social = current.role === 'KONSUMEN'
          ? { tiktok: current.tiktokUrl ?? null, instagram: current.instagramUrl ?? null, facebook: current.facebookUrl ?? null }
          : {
              tiktok: (body.tiktokUrl as string | undefined)?.trim() || '',
              instagram: (body.instagramUrl as string | undefined)?.trim() || '',
              facebook: (body.facebookUrl as string | undefined)?.trim() || '',
            };
        await tx.query(
          `UPDATE hck_users SET
             name = $2, nickname = $3, whatsapp_number = $4, pending_email = $5,
             tiktok_url = $6, instagram_url = $7, facebook_url = $8, updated_at = $9
           WHERE id = $1`,
          [current.id, name, nickname, whatsappNumber, pendingEmail, social.tiktok, social.instagram, social.facebook, now]
        );
        const employees = await tx.query(
          'UPDATE hck_employees SET name = $2, phone = $3, updated_at = $4 WHERE user_id = $1 RETURNING id',
          [current.id, name, whatsappNumber, now]
        );
        const customers = await tx.query(
          'UPDATE hck_customers SET name = $2, phone = $3, updated_at = $4 WHERE user_id = $1 AND deleted_at IS NULL RETURNING id',
          [current.id, name, whatsappNumber, now]
        );
        const audit = await insertAudit(tx, {
          actorUserId: current.id,
          actorName: name,
          actorRole: current.role,
          action: 'UPDATE_ACCOUNT_PROFILE',
          entity: 'UserAccount',
          entityId: current.id,
          ipAddress: getClientIp(req),
          beforeData: { name: current.name, email: current.email, whatsappNumber: current.whatsappNumber },
          afterData: { name, whatsappNumber, ...(emailChanged ? { pendingEmail: email } : {}) },
        });
        return {
          userId: current.id,
          employeeIds: employees.rows.map((row) => String(row.id)),
          customerIds: customers.rows.map((row) => String(row.id)),
          audit,
        };
      });
      return (await findUserById(ctx.db, changed.userId))!;
    });

    // Detail sesi ada di server: cukup selaraskan nama/email di semua sesi akun (Session ID tidak berubah).
    sessionStore.updateUserSessions(user.id, { name: user.name, email: user.email });
    const emailChange = emailChangeRequested ? await requestEmailChange(user, email) : null;
    res.json({ user: toSafeUser(user), ...(emailChange ? { emailChangePending: true, ...emailChange } : {}) });
  }));

  // ---------- Ganti password ----------
  router.post('/auth/change-password', requireAuth, handleAccount(async (req, res) => {
    const { oldPassword, newPassword } = (req.body || {}) as { oldPassword?: unknown; newPassword?: unknown };
    if (typeof oldPassword !== 'string' || typeof newPassword !== 'string' || !oldPassword || oldPassword.length > 128) {
      throw new HttpError(400, 'Password lama dan password baru wajib diisi.');
    }
    const policyError = passwordPolicyError(newPassword);
    if (policyError) throw new HttpError(400, policyError);
    const user = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const current = await lockUserById(tx, req.session!.userId);
        if (!current) throw new HttpError(404, 'Akun pengguna tidak ditemukan.');
        if (!current.passwordHash || !verifyPassword(oldPassword, current.passwordHash)) {
          throw new HttpError(400, 'Password lama tidak sesuai.');
        }
        if (oldPassword === newPassword) throw new HttpError(400, 'Password baru harus berbeda dari password lama.');
        const changedAt = new Date().toISOString();
        // Cabut semua sesi lama (perangkat lain); perangkat ini mendapat sesi baru di bawah.
        await tx.query(
          'UPDATE hck_users SET password_hash = $2, updated_at = $3, sessions_valid_after = $3 WHERE id = $1',
          [current.id, hashPassword(newPassword), changedAt]
        );
        const audit = await insertAudit(tx, {
          actorUserId: current.id,
          actorName: current.name,
          actorRole: current.role,
          action: 'CHANGE_PASSWORD',
          entity: 'UserAccount',
          entityId: current.id,
          ipAddress: getClientIp(req),
        });
        return { current, audit };
      });
      return result.current;
    });
    // Semua sesi lama (perangkat lain) dihapus; perangkat ini mendapat Session ID baru tanpa memperpanjang batas absolut.
    rotateUserSessions(req, res, { userId: user.id, role: user.role, email: user.email, name: user.name });
    res.json({ message: 'Password berhasil diperbarui.' });
  }));

  // ---------- Lupa password (kirim kode) ----------
  router.post('/auth/forgot-password', handleAccount(async (req, res) => {
    const ipAddress = getClientIp(req);
    const rateLimit = await consumePublicRateLimit(`password-reset-request:${ipAddress}`, 5, 15 * 60_000);
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSec || 900));
      throw new HttpError(429, 'Terlalu banyak permintaan kode pemulihan. Silakan coba lagi nanti.');
    }
    const emailInput = req.body?.email;
    if (typeof emailInput !== 'string') throw new HttpError(400, 'Masukkan alamat email akun Anda.');
    const email = emailInput.trim().toLowerCase();
    if (email.length > 180 || !EMAIL_PATTERN.test(email)) throw new HttpError(400, 'Format alamat email tidak valid.');

    // Audit SEC-005: jawaban SELALU sama (terdaftar atau tidak) agar email tidak dapat dienumerasi.
    // SMTP belum dikonfigurasi adalah kondisi server (bukan per akun), jadi tetap dilaporkan apa adanya.
    if (!isEmailConfigured()) {
      console.error('[PasswordResetEmailError] SMTP configuration is missing or invalid.');
      throw new HttpError(503, 'Layanan email belum dikonfigurasi. Hubungi administrator.');
    }
    const user = await dbStore.withSql(async ({ db }) => {
      const account = await findUserByEmail(db, email);
      return account && (await isAccountAvailableForAuthentication(db, account)) ? account : null;
    });
    if (user) {
      // Kode dibuat & dikirim di LATAR BELAKANG: lama penulisan kode dan pengiriman SMTP tidak boleh membedakan
      // waktu respons akun terdaftar vs tidak.
      void (async () => {
        try {
          const code = await createResetToken(user.id, user.email);
          await sendPasswordResetEmail(user.email, code);
          await dbStore.withSql(async (ctx) => {
            await insertAudit(ctx.db, {
              actorUserId: user.id,
              actorName: user.name,
              actorRole: user.role,
              action: 'REQUEST_PASSWORD_RESET',
              entity: 'UserAccount',
              entityId: user.id,
              ipAddress,
            });
          });
        } catch (error) {
          await clearResetToken(user.email).catch(() => undefined);
          console.error('[PasswordResetEmailError]', error instanceof EmailConfigurationError ? 'SMTP configuration is missing or invalid.' : 'SMTP delivery failed.');
        }
      })();
    }
    res.json({ message: 'Jika email tersebut terdaftar, kode pemulihan telah dikirim. Periksa kotak masuk/spam Anda. Kode berlaku selama 4 menit.' });
  }));

  // ---------- Reset password dengan kode ----------
  router.post('/auth/reset-password', handleAccount(async (req, res) => {
    const ipAddress = getClientIp(req);
    const rateLimit = await consumePublicRateLimit(`password-reset-verify:${ipAddress}`, 20, 15 * 60_000);
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSec || 900));
      throw new HttpError(429, 'Terlalu banyak percobaan verifikasi. Silakan coba lagi nanti.');
    }
    const { email, code, newPassword } = (req.body || {}) as { email?: unknown; code?: unknown; newPassword?: unknown };
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (
      typeof email !== 'string' || typeof code !== 'string' || typeof newPassword !== 'string'
      || !EMAIL_PATTERN.test(normalizedEmail) || !/^\d{6}$/.test(code.trim())
    ) {
      throw new HttpError(400, 'Email, kode verifikasi, dan password baru wajib diisi.');
    }
    const resetPolicyError = passwordPolicyError(newPassword);
    if (resetPolicyError) throw new HttpError(400, resetPolicyError);
    const verified = await verifyResetToken(normalizedEmail, code);
    if (!verified) {
      throw new HttpError(400, 'Kode verifikasi salah, kedaluwarsa setelah 4 menit, atau sudah melewati batas percobaan.');
    }
    await dbStore.withSql(async (ctx) => {
      await ctx.transaction(async (tx) => {
        const user = await lockUserById(tx, verified.userId);
        if (!user || !(await isAccountAvailableForAuthentication(tx, user))) throw new HttpError(404, 'Email tidak terdaftar.');
        const resetAt = new Date().toISOString();
        // sessions_valid_after: sesi yang mungkin dibajak ikut dicabut. Kode reset diterima lewat email →
        // kepemilikan email terbukti, sehingga akun pendaftaran yang belum terverifikasi ikut terverifikasi.
        await tx.query(
          'UPDATE hck_users SET password_hash = $2, updated_at = $3, sessions_valid_after = $3, email_verified = true WHERE id = $1',
          [user.id, hashPassword(newPassword), resetAt]
        );
        const audit = await insertAudit(tx, {
          actorUserId: user.id,
          actorName: user.name,
          actorRole: user.role,
          action: 'RESET_PASSWORD',
          entity: 'UserAccount',
          entityId: user.id,
          ipAddress,
        });
        return { userId: user.id, audit };
      });
    });
    res.json({ message: 'Password berhasil diperbarui. Silakan masuk.' });
  }));

  // ---------- Pembuatan akun oleh Admin / Pegawai ----------
  const createUserHandler = (allowedRole: 'PEGAWAI' | 'KONSUMEN') =>
    handleAccount(async (req, res) => {
      const parsed = createUserAccountSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Data akun tidak valid.');
      if (parsed.data.role !== allowedRole) throw new HttpError(403, 'Jenis akun tidak sesuai dengan menu pembuatan akun.');
      if (allowedRole === 'KONSUMEN' && !parsed.data.phone) {
        throw new HttpError(400, 'Nomor HP/WhatsApp konsumen wajib diisi.');
      }

      const user = await dbStore.withSql(async (ctx) => {
        const created = await ctx.transaction(async (tx) => {
          const assignedEmployee = allowedRole === 'KONSUMEN'
            ? req.session!.role === 'ADMIN'
              ? parsed.data.employeeId ? await findEmployeeById(tx, parsed.data.employeeId) : null
              : await findEmployeeByUserId(tx, req.session!.userId)
            : null;
          if (allowedRole === 'KONSUMEN' && !assignedEmployee) {
            throw new HttpError(400, req.session!.role === 'ADMIN' ? 'Pilih pegawai pendamping yang terdaftar.' : 'Profil pegawai Anda tidak valid.');
          }
          if (await hasConflictingAccount(tx, { username: parsed.data.username, email: parsed.data.email })) {
            throw new HttpError(409, 'Username atau email sudah terdaftar.');
          }
          const now = new Date().toISOString();
          const account: UserAccount = {
            id: makeId('usr'),
            username: parsed.data.username,
            email: parsed.data.email,
            name: parsed.data.name,
            whatsappNumber: parsed.data.phone || '',
            role: allowedRole,
            isActive: true,
            passwordHash: hashPassword(parsed.data.password),
            createdAt: now,
            updatedAt: now,
          };
          await insertUser(tx, account);
          let employee: Employee | null = null;
          let customer: Customer | null = null;
          let conversation: ChatConversation | null = null;
          if (allowedRole === 'PEGAWAI') {
            employee = {
              id: makeId('emp'),
              userId: account.id,
              name: account.name,
              email: account.email,
              phone: parsed.data.phone || '',
              position: parsed.data.position || 'Marketing Executive',
              targetMonthlyUnits: parsed.data.targetMonthlyUnits ?? 2,
              targetMonthlyRevenue: parsed.data.targetMonthlyRevenue ?? 1_000_000_000,
              commissionRatePercent: parsed.data.commissionRatePercent ?? 2,
              isActive: true,
              createdAt: now,
              updatedAt: now,
            };
            await insertEmployee(tx, employee);
          } else {
            customer = {
              id: makeId('cust'),
              userId: account.id,
              employeeId: assignedEmployee!.id,
              name: account.name,
              nik: '',
              phone: parsed.data.phone || '',
              email: account.email,
              address: '',
              occupation: parsed.data.employmentType === 'WIRASWASTA' ? 'Wiraswasta' : 'Karyawan Tetap/PNS',
              employmentType: parsed.data.employmentType || 'KARYAWAN_PNS',
              maritalStatus: parsed.data.maritalStatus || 'BELUM_MENIKAH_CERAI',
              monthlyIncome: 0,
              familyInfo: '',
              leadSource: parsed.data.leadSource || 'ADMIN_CREATED',
              leadStatus: 'LEAD_BARU',
              notes: parsed.data.customerNotes || 'Akun konsumen dibuat oleh Admin.',
              deletedAt: null,
              createdAt: now,
              updatedAt: now,
            };
            conversation = {
              id: makeId('conv'),
              customerId: customer.id,
              employeeId: assignedEmployee!.id,
              customerName: account.name,
              employeeName: assignedEmployee!.name,
              lastMessageAt: now,
              lastMessagePreview: 'Akun konsumen aktif. Silakan mulai konsultasi.',
            };
            await insertCustomer(tx, customer);
            await insertConversation(tx, conversation);
          }
          const audit = await insertAudit(tx, auditFor(req, {
            action: 'CREATE_USER_ACCOUNT',
            entity: 'UserAccount',
            entityId: account.id,
            afterData: { username: account.username, email: account.email, role: account.role },
          }));
          return { account, employee, customer, conversation, audit };
        });
        return created.account;
      });
      res.status(201).json({ user: toSafeUser(user) });
    });

  router.post('/admin/users', requireAuth, ...deps.requireAdminPermission('manage_users', 'manage_employees'), createUserHandler('PEGAWAI'));
  router.post('/admin/customers/accounts', requireAuth, ...deps.requireAdminPermission('manage_customers', 'manage_users'), createUserHandler('KONSUMEN'));
  router.post('/pegawai/customers/accounts', requireAuth, deps.requirePegawaiPermission('create_customer'), requireRole(['PEGAWAI']), createUserHandler('KONSUMEN'));

  // ---------- Aktif / nonaktifkan akun ----------
  router.put('/admin/users/:id/toggle-active', requireAuth, ...deps.requireAdminPermission('manage_users'), handleAccount(async (req, res) => {
    const isActive = await dbStore.withSql(async (ctx) => {
      const result = await ctx.transaction(async (tx) => {
        const user = await lockUserById(tx, req.params.id);
        if (!user) throw new HttpError(404, 'Pengguna tidak ditemukan.');
        if (user.id === req.session!.userId) throw new HttpError(400, 'Tidak dapat menonaktifkan akun sendiri.');
        if (req.session!.delegatedFrom && user.role === 'ADMIN') {
          throw new HttpError(403, 'Hanya Admin yang dapat mengubah status akun Admin.');
        }
        const nextActive = !user.isActive;
        const now = new Date().toISOString();
        await tx.query('UPDATE hck_users SET is_active = $2, updated_at = $3 WHERE id = $1', [user.id, nextActive, now]);
        const employees = await tx.query('UPDATE hck_employees SET is_active = $2 WHERE user_id = $1 RETURNING id', [user.id, nextActive]);
        const audit = await insertAudit(tx, auditFor(req, {
          action: 'TOGGLE_USER_ACTIVE',
          entity: 'UserAccount',
          entityId: user.id,
          beforeData: { isActive: user.isActive },
          afterData: { isActive: nextActive },
        }));
        return { userId: user.id, employeeIds: employees.rows.map((row) => String(row.id)), nextActive, audit, target: user };
      });
      if (result.target.role === 'ADMIN' && !result.nextActive) {
        raiseSecurityAlert({
          kind: 'ADMIN_DEACTIVATED',
          title: 'Akun Admin dinonaktifkan',
          message: `${req.session!.name} menonaktifkan akun Admin ${result.target.name} (${result.target.email}).`,
          excludeUserId: req.session!.userId,
        });
      }
      return result.nextActive;
    });
    res.json({ isActive });
  }));
}
