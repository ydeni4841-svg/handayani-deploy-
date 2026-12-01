import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { type NextFunction, type Request, type Response } from 'express';
import { hasActiveSession } from './security.ts';

/**
 * Pengamanan lapisan HTTP (audit keamanan 2026-11-27):
 * - SEC-002: di mode dev, Vite tidak boleh menyajikan file internal (data/, server/, private_storage/, …).
 * - SEC-007: body JSON besar hanya untuk pengguna yang login (atau upload publik tertentu).
 * - SEC-008: header keamanan + CSP.
 */

// ---------------------------------------------------------------- SEC-002: file internal di mode dev
/** Folder di root proyek yang TIDAK BOLEH disajikan dev server (Vite menyajikan apa pun di root proyek). */
const BLOCKED_ROOT_DIRS = new Set(['data', 'server', 'private_storage', 'public_uploads', 'tests', 'dist', '.vscode', '.git', '.claude']);
/** File di root proyek yang tidak boleh disajikan. */
const BLOCKED_ROOT_FILES = /^(?:\.env.*|package(?:-lock)?\.json|tsconfig\.json|eslint\.config\.mjs|firestore\.rules|server\.ts|vite\.config\.ts)$/i;
/** Ekstensi yang tidak pernah dibutuhkan frontend (di dalam proyek, di luar node_modules). */
const BLOCKED_EXTENSIONS = /\.(?:md|log|pem|crt|key|sqlite|db)$/i;

/** Daftar pola untuk `server.fs.deny` Vite (lapisan kedua). */
export const VITE_FS_DENY = [
  '.env', '.env.*', '*.{crt,pem,key}', '**/data/**', '**/server/**', '**/private_storage/**', '**/public_uploads/**',
  '**/tests/**', '**/*.md', '**/server.ts', '**/package-lock.json', '**/firestore.rules',
];

/**
 * true bila URL dev server menunjuk ke file internal proyek. `projectRoot` memakai garis miring "/".
 * URL /@fs/<path absolut> dipetakan relatif ke root; path di luar proyek diserahkan ke `server.fs` Vite.
 */
export function isBlockedDevPath(rawPath: string, projectRoot: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath.split('?')[0].split('#')[0]);
  } catch {
    return true; // encoding rusak → tolak
  }
  let normalized = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (normalized.split('/').includes('..')) return true;
  const root = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (normalized.startsWith('/@fs/')) {
    const absolute = normalized.slice('/@fs'.length).replace(/^\/([a-z]:)/i, '$1');
    if (!absolute.toLowerCase().startsWith(`${root}/`)) return false;
    normalized = absolute.slice(root.length);
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  if (segments[0] === 'node_modules' || segments[0].startsWith('@')) return false; // dependensi & modul virtual Vite
  if (BLOCKED_ROOT_DIRS.has(segments[0].toLowerCase())) return true;
  if (segments.length === 1 && BLOCKED_ROOT_FILES.test(segments[0])) return true;
  return BLOCKED_EXTENSIONS.test(segments[segments.length - 1]);
}

export function createDevFileGuard(projectRoot: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) return next();
    if (isBlockedDevPath(req.originalUrl, projectRoot) || isBlockedDevPath(req.path, projectRoot)) {
      return res.status(403).type('text/plain').send('Forbidden');
    }
    return next();
  };
}

// ---------------------------------------------------------------- SEC-007: batas ukuran body
export const BODY_LIMITS = {
  /** Tanpa sesi: formulir publik biasa (prospek, login, registrasi). */
  anonymous: '100kb',
  /** Upload publik tanpa login: lamaran kerja (CV maks. 3 MB → ±4 MB base64). */
  publicUpload: '5mb',
  /** Pengguna login: dokumen hingga 10 MB (±13,4 MB base64). */
  authenticated: '16mb',
} as const;
const PUBLIC_UPLOAD_PATHS = new Set(['/api/public/karier/apply']);

const parsers = {
  anonymous: express.json({ limit: BODY_LIMITS.anonymous }),
  publicUpload: express.json({ limit: BODY_LIMITS.publicUpload }),
  authenticated: express.json({ limit: BODY_LIMITS.authenticated }),
};

/** Pilih parser sesuai konteks SEBELUM body dibaca: tanpa sesi valid, body besar ditolak 413 tanpa diparse. */
export function sizedJsonBodyParser(req: Request, res: Response, next: NextFunction) {
  if (hasActiveSession(req)) return parsers.authenticated(req, res, next);
  if (PUBLIC_UPLOAD_PATHS.has(req.path)) return parsers.publicUpload(req, res, next);
  return parsers.anonymous(req, res, next);
}

// ---------------------------------------------------------------- SEC-008: header keamanan
/** Hash sha256 setiap <script> inline di index.html (untuk CSP tanpa 'unsafe-inline'). */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  const pattern = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    if (match[1].trim()) hashes.push(`'sha256-${crypto.createHash('sha256').update(match[1]).digest('base64')}'`);
  }
  return hashes;
}

export function buildContentSecurityPolicy(scriptHashes: string[], firebaseAuthDomain: string): string {
  return [
    "default-src 'self'",
    // 'wasm-unsafe-eval': MediaPipe (deteksi wajah absensi) menjalankan WebAssembly dari origin sendiri.
    `script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.join(' ')} https://apis.google.com https://www.gstatic.com`.replace(/\s+/g, ' ').trim(),
    // Atribut style={{…}} React dan font Google memerlukan style inline.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    // Gambar website bisa dari Cloudinary/URL https yang diatur Admin; pratinjau berkas memakai blob:.
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com",
    `frame-src 'self' blob: https://${firebaseAuthDomain} https://accounts.google.com https://www.openstreetmap.org`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function createSecurityHeaders(options: { production: boolean; csp?: string }) {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (options.csp) res.setHeader('Content-Security-Policy', options.csp);
    else res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    if (options.production) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

/** CSP produksi dari dist/index.html yang sudah dibangun (hash script inline dihitung saat start). */
export function productionCsp(indexHtmlPath: string, firebaseAuthDomain: string): string {
  const html = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';
  return buildContentSecurityPolicy(inlineScriptHashes(html), firebaseAuthDomain);
}
