import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import type { RoleName } from '../src/shared/types.ts';
import { idleExpiresAt, sessionNow, sessionStore, type SessionRecord } from './session-store.ts';

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();

const SESSION_COOKIE_NAME = 'hck_session';
export const SESSION_SECRET_MIN_LENGTH = 32;

/**
 * Kunci HMAC sesi. TIDAK PERNAH diturunkan dari nilai yang dapat ditebak (audit SEC-001):
 * - SESSION_SECRET terisi → wajib ≥ 32 karakter (selain itu server menolak start).
 * - Kosong di production → server menolak start.
 * - Kosong di dev/test → kunci acak per proses (sesi tidak bertahan setelah restart), disertai peringatan.
 */
export function resolveSessionSecret(env: NodeJS.ProcessEnv = process.env): { secret: string; ephemeral: boolean } {
  const configured = env.SESSION_SECRET?.trim() ?? '';
  if (configured) {
    if (configured.length < SESSION_SECRET_MIN_LENGTH) {
      throw new Error(`SESSION_SECRET minimal ${SESSION_SECRET_MIN_LENGTH} karakter. Buat dengan: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`);
    }
    return { secret: configured, ephemeral: false };
  }
  if (env.NODE_ENV === 'production') throw new Error('SESSION_SECRET wajib diset (minimal 32 karakter) saat mode production.');
  return { secret: crypto.randomBytes(48).toString('hex'), ephemeral: true };
}

const resolvedSecret = resolveSessionSecret();
if (resolvedSecret.ephemeral && !process.env.NODE_TEST_CONTEXT) {
  console.warn('[Security] SESSION_SECRET kosong: memakai kunci acak sementara. Semua sesi berakhir saat server restart. Isi SESSION_SECRET di .env.');
}
const SESSION_SECRET = resolvedSecret.secret;

export interface SessionUserSnapshot {
  role: RoleName;
  isActive: boolean;
  /** ISO timestamp; token yang diterbitkan sebelum waktu ini dianggap dicabut (mis. setelah ganti password). */
  sessionsValidAfter?: string;
}

type SessionUserLookup = (userId: string) => Promise<SessionUserSnapshot | null> | SessionUserSnapshot | null;
let sessionUserLookup: SessionUserLookup | null = null;

/** Sumber kebenaran status akun untuk setiap request (sejak Tahap 1: query SQL). */
export function configureSessionUserLookup(lookup: SessionUserLookup) {
  sessionUserLookup = lookup;
}

/** Token dianggap dicabut bila diterbitkan sebelum `sessionsValidAfter` (presisi detik). */
export function isSessionRevoked(issuedAtSec: number | undefined, sessionsValidAfter: string | undefined): boolean {
  if (!sessionsValidAfter) return false;
  const validAfterMs = Date.parse(sessionsValidAfter);
  if (!Number.isFinite(validAfterMs)) return false;
  return (issuedAtSec ?? 0) < Math.floor(validAfterMs / 1000);
}

async function refreshSessionFromDatabase(payload: SessionPayload, sessionId: string): Promise<SessionPayload | null> {
  if (!sessionUserLookup) return payload;
  const currentUser = await sessionUserLookup(payload.userId);
  if (!currentUser?.isActive || isSessionRevoked(payload.iat, currentUser.sessionsValidAfter)) {
    // Akun nonaktif / sesi dicabut → hapus dari penyimpanan, bukan sekadar ditolak.
    sessionStore.destroy(sessionId);
    return null;
  }
  if (payload.role === currentUser.role) return payload;
  return { ...payload, role: currentUser.role };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

/** Data sesi yang terlihat oleh route (dibangun dari catatan sesi di memori server). */
export interface SessionPayload {
  userId: string;
  role: RoleName;
  email: string;
  name: string;
  /** Waktu sesi diterbitkan (detik epoch); dipakai untuk pencabutan via sessionsValidAfter. */
  iat: number;
  /** Batas absolut 12 jam (detik epoch). */
  exp: number;
  /** Sesi berakhir pada waktu ini bila tidak ada aktivitas (detik epoch). */
  idleExp: number;
  /** Diisi bila pegawai sementara bertindak sebagai Admin karena izin yang diberikan Admin. */
  delegatedFrom?: RoleName;
}

function toSessionPayload(record: SessionRecord): SessionPayload {
  return {
    userId: record.userId,
    role: record.role,
    email: record.email,
    name: record.name,
    iat: Math.floor(record.createdAt / 1000),
    exp: Math.floor(record.absoluteExpiresAt / 1000),
    idleExp: Math.floor(idleExpiresAt(record) / 1000),
  };
}

/**
 * Membuat sesi server-side baru dengan Session ID acak baru. Mengembalikan Session ID (isi cookie).
 * `absoluteTtlSeconds` opsional memperpendek batas absolut (tidak pernah melebihi 12 jam).
 */
export function createSession(
  data: Pick<SessionPayload, 'userId' | 'role' | 'email' | 'name'>,
  absoluteTtlSeconds?: number,
  options: { persistent?: boolean } = {}
): string {
  const now = sessionNow();
  const { sessionId } = sessionStore.create(
    { userId: data.userId, role: data.role, email: data.email, name: data.name, persistent: options.persistent ?? false },
    { now, absoluteExpiresAt: absoluteTtlSeconds ? now + absoluteTtlSeconds * 1000 : undefined }
  );
  return sessionId;
}

/** Membaca sesi tanpa menghitungnya sebagai aktivitas (diagnostik & test). */
export function peekSession(sessionId: string): SessionPayload | null {
  const record = sessionStore.get(sessionId, { touch: false });
  return record ? toSessionPayload(record) : null;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const rawValue = pair.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      // Cookie dengan percent-encoding rusak diabaikan, bukan memicu error 500.
      continue;
    }
  }
  return result;
}

/**
 * Nama cookie sesi. Saat HTTPS (Secure) dipakai prefiks `__Host-`: browser hanya menerima cookie ini dari
 * origin HTTPS, dengan Path=/ dan tanpa Domain, sehingga subdomain/HTTP tidak bisa menimpanya.
 */
export function sessionCookieName(env: NodeJS.ProcessEnv = process.env): string {
  return shouldUseSecureCookies(env) ? `__Host-${SESSION_COOKIE_NAME}` : SESSION_COOKIE_NAME;
}

function readSessionId(req: Request): string | undefined {
  return parseCookies(req)[sessionCookieName()];
}

/**
 * Cookie sesi: HttpOnly (tak terbaca JavaScript → aman dari pencurian via XSS), SameSite=Strict (tidak
 * ikut request lintas situs → CSRF), Secure di production/HTTPS (hanya lewat koneksi terenkripsi).
 * `persistent` (Ingat saya) → bertahan setelah browser ditutup, tetapi tetap maksimal sisa batas absolut;
 * selain itu cookie sesi browser (hilang saat browser ditutup).
 */
export function setSessionCookie(res: Response, sessionId: string, persistent: boolean): void {
  const record = sessionStore.get(sessionId, { touch: false });
  const parts = [
    `${sessionCookieName()}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Priority=High',
  ];
  if (persistent && record) parts.push(`Max-Age=${Math.max(1, Math.floor((record.absoluteExpiresAt - sessionNow()) / 1000))}`);
  if (shouldUseSecureCookies()) parts.push('Secure');
  // append (bukan setHeader): bisa dikirim bersama cookie lain, mis. cookie perangkat.
  res.append('Set-Cookie', parts.join('; '));
}

export function shouldUseSecureCookies(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' || /^https:\/\//i.test((env.APP_URL || '').replace(/^["']|["']$/g, '').trim());
}

export function clearSessionCookie(res: Response): void {
  res.append(
    'Set-Cookie',
    `${sessionCookieName()}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${shouldUseSecureCookies() ? '; Secure' : ''}`
  );
}

/**
 * Login berhasil → REGENERASI Session ID: sesi lama yang dibawa browser (bila ada) dihapus dan diganti ID
 * baru, sehingga ID yang mungkin sudah diketahui penyerang sebelum login (session fixation) tidak berguna.
 */
export function startLoginSession(
  req: Request,
  res: Response,
  user: Pick<SessionPayload, 'userId' | 'role' | 'email' | 'name'>,
  persistent: boolean
): string {
  sessionStore.destroy(readSessionId(req));
  const sessionId = createSession(user, undefined, { persistent });
  setSessionCookie(res, sessionId, persistent);
  return sessionId;
}

/**
 * Setelah ganti password/email: semua sesi akun dihapus (perangkat lain keluar) dan perangkat ini mendapat
 * Session ID baru. Batas absolut sesi lama TIDAK diperpanjang.
 */
export function rotateUserSessions(req: Request, res: Response, user: Pick<SessionPayload, 'userId' | 'role' | 'email' | 'name'>): void {
  const current = sessionStore.get(readSessionId(req), { touch: false });
  sessionStore.destroyUserSessions(user.userId);
  const persistent = current?.persistent ?? false;
  const remainingSec = current ? Math.max(60, Math.floor((current.absoluteExpiresAt - sessionNow()) / 1000)) : undefined;
  setSessionCookie(res, createSession(user, remainingSec, { persistent }), persistent);
}

/** Logout: hapus sesi dari penyimpanan server (salinan cookie yang dicuri ikut tidak berlaku) & cookie. */
export function endSession(req: Request, res: Response): void {
  sessionStore.destroy(readSessionId(req));
  clearSessionCookie(res);
}

/** Ada sesi aktif (tanpa query database, tanpa menghitung aktivitas) — untuk batas ukuran body sebelum parsing. */
export function hasActiveSession(req: Request): boolean {
  return Boolean(sessionStore.get(readSessionId(req), { touch: false }));
}

// ===== Penyimpanan state keamanan (pencabutan token, brute-force, rate limit, kode reset) =====
/**
 * Setiap catatan keamanan diakses lewat operasi atomik per kunci. Produksi memakai PostgreSQL
 * (lihat server/security-sql.ts) sehingga konsisten di semua instance: kode reset yang diminta di
 * server A dapat diverifikasi di server B, token yang di-logout ditolak di semua server, dan batas
 * percobaan login berlaku total, bukan per server. Tanpa konfigurasi (unit test murni) dipakai memori.
 */
export interface SecurityRecordValue {
  data: Record<string, unknown>;
  expiresAt: number;
}

export interface SecurityStorage {
  read(kind: string, key: string, now: number): Promise<SecurityRecordValue | null>;
  /**
   * Baca–ubah–tulis atomik. `next`: null = hapus, undefined = tidak berubah.
   * `persisted` false bila penyimpanan menolak (mis. kapasitas memori penuh).
   */
  update<T>(
    kind: string,
    key: string,
    now: number,
    fn: (current: SecurityRecordValue | null) => { next: SecurityRecordValue | null | undefined; result: T }
  ): Promise<{ result: T; persisted: boolean }>;
}

/** Penyimpanan di memori — hanya untuk unit test yang memanggil fungsi keamanan tanpa server. */
function createMemorySecurityStorage(): SecurityStorage {
  const records = new Map<string, SecurityRecordValue>();
  const read = (kind: string, key: string, now: number): SecurityRecordValue | null => {
    const record = records.get(`${kind}:${key}`);
    if (!record) return null;
    if (record.expiresAt <= now) {
      records.delete(`${kind}:${key}`);
      return null;
    }
    return record;
  };
  return {
    async read(kind, key, now) {
      return read(kind, key, now);
    },
    async update(kind, key, now, fn) {
      const { next, result } = fn(read(kind, key, now));
      if (next === null) records.delete(`${kind}:${key}`);
      else if (next) records.set(`${kind}:${key}`, next);
      return { result, persisted: true };
    },
  };
}

const memorySecurityStorage = createMemorySecurityStorage();

let securityStorage: SecurityStorage = memorySecurityStorage;

export function configureSecurityStorage(storage: SecurityStorage | null): void {
  securityStorage = storage ?? memorySecurityStorage;
}

// ===== Brute-force login =====
interface RateEntry extends Record<string, unknown> {
  failures: number;
  lockedUntil: number;
  windowStart: number;
}
const LOGIN_KIND = 'LOGIN_FAILURE';
const MAX_FAILURES = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export async function checkLoginRateLimit(key: string): Promise<{ allowed: boolean; retryAfterSec?: number }> {
  const now = Date.now();
  const { result } = await securityStorage.update<{ allowed: boolean; retryAfterSec?: number }>(LOGIN_KIND, key, now, (current) => {
    const entry = current?.data as RateEntry | undefined;
    if (!entry) return { next: undefined, result: { allowed: true } };
    if (entry.lockedUntil > now) {
      return { next: undefined, result: { allowed: false, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) } };
    }
    // Jendela lama sudah lewat → bersihkan catatan.
    return { next: now - entry.windowStart > LOCK_DURATION_MS ? null : undefined, result: { allowed: true } };
  });
  return result;
}

/** Batas gagal per AKUN (lintas IP & variasi identifier). Lebih longgar dari per-IP agar akun korban tidak mudah dikunci orang lain. */
export const MAX_ACCOUNT_LOGIN_FAILURES = 10;

/** Catat percobaan gagal; mengembalikan true bila percobaan ini membuat kunci aktif (baru terkunci). */
export async function recordLoginFailure(key: string, maxFailures = MAX_FAILURES): Promise<boolean> {
  const now = Date.now();
  const { result } = await securityStorage.update<boolean>(LOGIN_KIND, key, now, (current) => {
    const stored = current?.data as RateEntry | undefined;
    const entry: RateEntry = stored ? { ...stored } : { failures: 0, lockedUntil: 0, windowStart: now };
    if (now - entry.windowStart > LOCK_DURATION_MS) {
      entry.failures = 0;
      entry.windowStart = now;
    }
    entry.failures += 1;
    const justLocked = entry.failures === maxFailures;
    if (entry.failures >= maxFailures) entry.lockedUntil = now + LOCK_DURATION_MS;
    return { next: { data: entry, expiresAt: Math.max(entry.lockedUntil, entry.windowStart + LOCK_DURATION_MS) }, result: justLocked };
  });
  return result;
}

export async function clearLoginFailure(key: string): Promise<void> {
  await securityStorage.update(LOGIN_KIND, key, Date.now(), () => ({ next: null, result: undefined }));
}

// ===== Rate limit endpoint publik =====
interface PublicRateEntry extends Record<string, unknown> {
  count: number;
  resetAt: number;
}
const RATE_KIND = 'RATE_LIMIT';

export async function consumePublicRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSec?: number }> {
  const now = Date.now();
  const { result, persisted } = await securityStorage.update<{ allowed: boolean; retryAfterSec?: number }>(RATE_KIND, key, now, (current) => {
    const stored = current?.data as PublicRateEntry | undefined;
    const entry: PublicRateEntry = stored && stored.resetAt > now ? { ...stored } : { count: 0, resetAt: now + windowMs };
    if (entry.count >= maxRequests) {
      return { next: undefined, result: { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) } };
    }
    entry.count += 1;
    return { next: { data: entry, expiresAt: entry.resetAt }, result: { allowed: true } };
  });
  // Penyimpanan penuh (indikasi banjir request) → tolak dengan aman alih-alih membiarkan lolos.
  if (result.allowed && !persisted) return { allowed: false, retryAfterSec: 60 };
  return result;
}

// ===== Akses generik ke penyimpanan keamanan (kode sekali pakai, perangkat, penghitung) =====
export function readSecurityRecord(kind: string, key: string): Promise<SecurityRecordValue | null> {
  return securityStorage.read(kind, key, Date.now());
}

export async function updateSecurityRecord<T>(
  kind: string,
  key: string,
  fn: (current: SecurityRecordValue | null, now: number) => { next: SecurityRecordValue | null | undefined; result: T }
): Promise<T> {
  const now = Date.now();
  const { result } = await securityStorage.update<T>(kind, key, now, (current) => fn(current, now));
  return result;
}

/** HMAC kode sekali pakai dengan SESSION_SECRET (isi penyimpanan yang bocor tidak membuka kode). */
export function hashOneTimeCode(code: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(`otp:${code.trim()}`).digest('hex');
}

export function oneTimeCodeMatches(code: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashOneTimeCode(code), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}

/** Penghitung kejadian per jendela waktu (mis. login gagal se-sistem). Mengembalikan jumlah setelah penambahan. */
export async function incrementWindowCounter(key: string, windowMs: number): Promise<number> {
  return updateSecurityRecord<number>('EVENT_COUNTER', key, (current, now) => {
    const stored = current?.data as { count: number; resetAt: number } | undefined;
    const entry = stored && stored.resetAt > now ? { ...stored } : { count: 0, resetAt: now + windowMs };
    entry.count += 1;
    return { next: { data: entry, expiresAt: entry.resetAt }, result: entry.count };
  });
}

// ===== Cookie perangkat (percayai perangkat untuk MFA & deteksi perangkat baru) =====
const DEVICE_COOKIE_NAME = 'hck_device';
const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** ID perangkat dari cookie; dibuat (dan dikirim) bila belum ada. Yang disimpan di server hanya hash-nya. */
export function ensureDeviceId(req: Request, res: Response): string {
  const existing = parseCookies(req)[DEVICE_COOKIE_NAME];
  if (existing && /^[A-Za-z0-9_-]{32,64}$/.test(existing)) return existing;
  const created = crypto.randomBytes(32).toString('base64url');
  res.append('Set-Cookie', `${DEVICE_COOKIE_NAME}=${created}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_COOKIE_MAX_AGE}${shouldUseSecureCookies() ? '; Secure' : ''}`);
  return created;
}

export function deviceKey(userId: string, deviceId: string): string {
  return `${userId}:${crypto.createHash('sha256').update(deviceId).digest('hex').slice(0, 40)}`;
}

// ===== Kode reset password (berlaku 4 menit) =====
const RESET_KIND = 'PASSWORD_RESET';
const RESET_TOKEN_TTL_MS = 4 * 60 * 1000;
const MAX_RESET_CODE_ATTEMPTS = 5;

interface ResetRecord extends Record<string, unknown> {
  userId: string;
  email: string;
  codeHash: string;
  expiresAt: number;
  failedAttempts: number;
}

/** HMAC dengan SESSION_SECRET: kode 6 digit tidak dapat ditebak dari isi penyimpanan yang bocor. */
function hashResetCode(code: string): Buffer {
  return crypto.createHmac('sha256', SESSION_SECRET).update(code).digest();
}

export async function createResetToken(userId: string, email: string, now = Date.now()): Promise<string> {
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const record: ResetRecord = {
    userId,
    email: email.toLowerCase(),
    codeHash: hashResetCode(code).toString('hex'),
    expiresAt: now + RESET_TOKEN_TTL_MS,
    failedAttempts: 0,
  };
  await securityStorage.update(RESET_KIND, email.toLowerCase(), now, () => ({ next: { data: record, expiresAt: record.expiresAt }, result: undefined }));
  return code;
}

export async function clearResetToken(email: string): Promise<void> {
  await securityStorage.update(RESET_KIND, email.toLowerCase(), Date.now(), () => ({ next: null, result: undefined }));
}

/** Verifikasi atomik: kode sekali pakai, kedaluwarsa 4 menit, terkunci setelah 5 percobaan salah. */
export async function verifyResetToken(email: string, code: string, now = Date.now()): Promise<ResetRecord | null> {
  const { result } = await securityStorage.update<ResetRecord | null>(RESET_KIND, email.toLowerCase(), now, (current) => {
    const stored = current?.data as ResetRecord | undefined;
    if (!stored) return { next: undefined, result: null };
    if (stored.expiresAt <= now) return { next: null, result: null };
    const candidateHash = hashResetCode(code.trim());
    const storedHash = Buffer.from(stored.codeHash, 'hex');
    if (storedHash.length !== candidateHash.length || !crypto.timingSafeEqual(candidateHash, storedHash)) {
      const failedAttempts = stored.failedAttempts + 1;
      return {
        next: failedAttempts >= MAX_RESET_CODE_ATTEMPTS ? null : { data: { ...stored, failedAttempts }, expiresAt: stored.expiresAt },
        result: null,
      };
    }
    // Benar → hapus (sekali pakai).
    return { next: null, result: stored };
  });
  return result;
}

export async function verifyFirebaseIdToken(idToken: string) {
  return adminAuth.verifyIdToken(idToken);
}

export interface AuthedRequest extends Request {
  session?: SessionPayload;
}

/** Header dari frontend untuk request latar belakang (polling/refresh otomatis) yang bukan aktivitas pengguna. */
export const SESSION_ACTIVITY_HEADER = 'x-session-activity';

/**
 * Request yang TIDAK memperpanjang idle timeout: request latar belakang yang ditandai frontend, dan
 * koneksi real-time (EventSource menyambung ulang sendiri tanpa aksi pengguna).
 */
export function isPassiveRequest(req: Request): boolean {
  const header = req.headers[SESSION_ACTIVITY_HEADER];
  if ((Array.isArray(header) ? header[0] : header) === 'passive') return true;
  return (req.originalUrl || req.url || '').split('?')[0].endsWith('/realtime/stream');
}

/**
 * Sesi dari cookie (satu-satunya sumber; header Authorization tidak diterima agar token tidak pernah
 * perlu dipegang JavaScript). Aktivitas pengguna menggeser idle timeout; batas absolut tetap.
 */
export async function extractSession(req: AuthedRequest, options: { touch?: boolean } = {}): Promise<SessionPayload | null> {
  const sessionId = readSessionId(req);
  if (!sessionId) return null;
  const record = sessionStore.get(sessionId, { touch: options.touch ?? !isPassiveRequest(req) });
  if (!record) return null;
  return refreshSessionFromDatabase(toSessionPayload(record), sessionId);
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  extractSession(req).then(
    (session) => {
      if (!session) {
        // Header agar frontend dapat membedakan "sesi habis" dari 401 lain (mis. password salah).
        res.setHeader('X-Session-Expired', '1');
        res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir. Silakan login kembali.' });
        return;
      }
      req.session = session;
      next();
    },
    // Database tidak dapat dihubungi: teruskan ke error handler (500/503), jangan anggap login valid.
    next
  );
}

export function requireRole(allowedRoles: RoleName[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.session) {
      return res.status(401).json({ error: 'Autentikasi diperlukan.' });
    }
    if (!allowedRoles.includes(req.session.role)) {
      return res.status(403).json({ error: 'Akses ditolak: Anda tidak memiliki hak untuk tindakan ini.' });
    }
    return next();
  };
}

/**
 * Jumlah reverse proxy tepercaya di depan server (TRUST_PROXY_HOPS, default 0).
 * Bila 0, header X-Forwarded-For diabaikan sehingga klien tidak dapat memalsukan IP
 * untuk menghindari rate limit login / reset password.
 */
function getTrustedProxyHops(): number {
  const hops = Number.parseInt(process.env.TRUST_PROXY_HOPS || '0', 10);
  return Number.isFinite(hops) && hops > 0 ? Math.min(hops, 10) : 0;
}

export function getClientIp(req: Request): string {
  const socketIp = req.socket?.remoteAddress || '127.0.0.1';
  const hops = getTrustedProxyHops();
  if (hops === 0) return socketIp;
  const forwarded = req.headers['x-forwarded-for'];
  const header = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  if (typeof header !== 'string' || !header.trim()) return socketIp;
  // Rantai: client, proxy1, proxy2 ... ; entri paling kanan ditambahkan proxy tepercaya terdekat.
  const chain = header.split(',').map((entry) => entry.trim()).filter(Boolean);
  const index = chain.length - hops;
  return chain[Math.max(0, index)] || socketIp;
}
