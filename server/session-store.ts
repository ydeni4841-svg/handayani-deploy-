import crypto from 'node:crypto';
import type { RoleName } from '../src/shared/types.ts';

/**
 * Penyimpanan sesi login di memori server (server-side session).
 *
 * - Browser hanya memegang Session ID acak 256-bit (opaque) di cookie HttpOnly; seluruh detail sesi
 *   (user, role, waktu aktivitas, batas waktu) hanya ada di sini.
 * - Kunci Map = SHA-256 dari Session ID, sehingga dump memori/log tidak memuat ID yang bisa dipakai ulang.
 * - Idle timeout 90 menit: sesi berakhir bila tidak ada aktivitas pengguna selama itu.
 * - Absolute timeout 12 jam sejak login: sesi wajib berakhir walau pengguna terus aktif.
 * - Sesi hilang saat server restart, dan TIDAK dibagi antar-instance (multi-server butuh sticky session
 *   atau adapter Redis yang mengimplementasikan interface yang sama).
 */

export const SESSION_IDLE_TIMEOUT_MS = 90 * 60 * 1000;
export const SESSION_ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000;
/** Batas sesi aktif per akun; sesi paling lama tidak aktif dibuang lebih dulu. */
export const MAX_SESSIONS_PER_USER = 20;
/** Batas total sesi di memori (pelindung kehabisan RAM); sesi paling lama tidak aktif dibuang lebih dulu. */
export const MAX_SESSIONS_TOTAL = 100_000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// ===== Jam sesi =====
/**
 * Semua perhitungan waktu sesi memakai jam ini, bukan Date.now() langsung, supaya test dapat mensimulasikan
 * 90 menit / 12 jam berlalu TANPA memalsukan Date.now global. (Date.now palsu ikut dibaca PostgreSQL WASM/PGlite:
 * timer internalnya terjadwal ke "masa depan" dan menahan proses test sepanjang selisih jamnya.)
 */
let sessionClockOffsetMs = 0;

export function sessionNow(): number {
  return Date.now() + sessionClockOffsetMs;
}

function assertTestContext(fn: string): void {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error(`${fn}() hanya boleh dipakai di test (node --test).`);
}

/** TEST: majukan (atau mundurkan bila negatif) jam sesi. Hanya berlaku di dalam test runner. */
export function advanceSessionClock(ms: number): void {
  assertTestContext('advanceSessionClock');
  sessionClockOffsetMs += ms;
}

/** TEST: kembalikan jam sesi ke waktu nyata. */
export function resetSessionClock(): void {
  sessionClockOffsetMs = 0;
}

export interface SessionData {
  userId: string;
  role: RoleName;
  email: string;
  name: string;
  /** Cookie bertahan setelah browser ditutup ("Ingat saya"), tetap dibatasi absolute timeout. */
  persistent?: boolean;
}

export interface SessionRecord extends SessionData {
  /** Waktu sesi diterbitkan (ms epoch). Dipakai juga untuk pencabutan via sessionsValidAfter. */
  createdAt: number;
  lastActivityAt: number;
  /** Batas absolut (ms epoch); tidak pernah diperpanjang oleh aktivitas. */
  absoluteExpiresAt: number;
}

export type SessionEndReason = 'IDLE' | 'ABSOLUTE';

function hashSessionId(sessionId: string): string {
  return crypto.createHash('sha256').update(sessionId).digest('base64url');
}

export function isWellFormedSessionId(value: string | undefined): value is string {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}

export function idleExpiresAt(record: SessionRecord): number {
  return Math.min(record.lastActivityAt + SESSION_IDLE_TIMEOUT_MS, record.absoluteExpiresAt);
}

export function sessionEndReason(record: SessionRecord, now: number): SessionEndReason | null {
  if (now >= record.absoluteExpiresAt) return 'ABSOLUTE';
  if (now - record.lastActivityAt >= SESSION_IDLE_TIMEOUT_MS) return 'IDLE';
  return null;
}

export class MemorySessionStore {
  /** Urutan Map = urutan aktivitas (paling lama tidak aktif di depan) → eviksi O(1). */
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly byUser = new Map<string, Set<string>>();
  private sweepTimer: NodeJS.Timeout | null = null;

  private readonly limits: { perUser: number; total: number };

  // Tanpa parameter property: `npm start` menjalankan .ts langsung dengan Node (mode strip-only).
  constructor(limits = { perUser: MAX_SESSIONS_PER_USER, total: MAX_SESSIONS_TOTAL }) {
    this.limits = limits;
  }

  /** Membuat sesi baru dengan ID acak baru (regenerasi). Mengembalikan Session ID mentah untuk cookie. */
  create(data: SessionData, options: { now?: number; absoluteExpiresAt?: number } = {}): { sessionId: string; record: SessionRecord } {
    const now = options.now ?? sessionNow();
    const sessionId = crypto.randomBytes(32).toString('base64url');
    const absoluteCap = now + SESSION_ABSOLUTE_TIMEOUT_MS;
    const record: SessionRecord = {
      ...data,
      createdAt: now,
      lastActivityAt: now,
      absoluteExpiresAt: Math.min(options.absoluteExpiresAt ?? absoluteCap, absoluteCap),
    };
    const key = hashSessionId(sessionId);
    this.sessions.set(key, record);
    const own = this.byUser.get(data.userId) ?? new Set<string>();
    own.add(key);
    this.byUser.set(data.userId, own);
    this.enforceLimits(data.userId);
    this.ensureSweeper();
    return { sessionId, record };
  }

  /**
   * Mengambil sesi yang masih berlaku. `touch` = aktivitas pengguna nyata → geser idle timeout.
   * Sesi yang sudah lewat batas langsung dihapus.
   */
  get(sessionId: string | undefined, options: { now?: number; touch?: boolean } = {}): SessionRecord | null {
    if (!isWellFormedSessionId(sessionId)) return null;
    const key = hashSessionId(sessionId);
    const record = this.sessions.get(key);
    if (!record) return null;
    const now = options.now ?? sessionNow();
    if (sessionEndReason(record, now)) {
      this.removeKey(key);
      return null;
    }
    if (options.touch) {
      record.lastActivityAt = now;
      // Pindah ke belakang Map (paling baru aktif).
      this.sessions.delete(key);
      this.sessions.set(key, record);
    }
    return record;
  }

  destroy(sessionId: string | undefined): boolean {
    if (!isWellFormedSessionId(sessionId)) return false;
    return this.removeKey(hashSessionId(sessionId));
  }

  /** Menghapus semua sesi akun (mis. ganti password); `exceptSessionId` dipertahankan bila diisi. */
  destroyUserSessions(userId: string, exceptSessionId?: string): number {
    const own = this.byUser.get(userId);
    if (!own) return 0;
    const keep = exceptSessionId && isWellFormedSessionId(exceptSessionId) ? hashSessionId(exceptSessionId) : null;
    let removed = 0;
    for (const key of [...own]) {
      if (key === keep) continue;
      if (this.removeKey(key)) removed += 1;
    }
    return removed;
  }

  /** Menyelaraskan nama/email di semua sesi akun setelah profil diubah (tanpa menerbitkan cookie baru). */
  updateUserSessions(userId: string, patch: Partial<Pick<SessionData, 'name' | 'email' | 'role'>>): void {
    for (const key of this.byUser.get(userId) ?? []) {
      const record = this.sessions.get(key);
      if (record) Object.assign(record, patch);
    }
  }

  sweep(now = sessionNow()): number {
    let removed = 0;
    for (const [key, record] of this.sessions) {
      if (sessionEndReason(record, now) && this.removeKey(key)) removed += 1;
    }
    return removed;
  }

  get size(): number {
    return this.sessions.size;
  }

  countForUser(userId: string): number {
    return this.byUser.get(userId)?.size ?? 0;
  }

  clear(): void {
    this.sessions.clear();
    this.byUser.clear();
  }

  private removeKey(key: string): boolean {
    const record = this.sessions.get(key);
    if (!record) return false;
    this.sessions.delete(key);
    const own = this.byUser.get(record.userId);
    if (own) {
      own.delete(key);
      if (own.size === 0) this.byUser.delete(record.userId);
    }
    return true;
  }

  private enforceLimits(userId: string): void {
    const own = this.byUser.get(userId);
    if (own && own.size > this.limits.perUser) {
      // Set menyimpan urutan pembuatan → buang sesi paling lama milik akun ini.
      for (const key of own) {
        if (own.size <= this.limits.perUser) break;
        this.removeKey(key);
      }
    }
    while (this.sessions.size > this.limits.total) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey === undefined) break;
      this.removeKey(oldestKey);
    }
  }

  private ensureSweeper(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }
}

export const sessionStore = new MemorySessionStore();
