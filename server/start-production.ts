/**
 * Entry point produksi (`npm start`). NODE_ENV diset SEBELUM modul server dimuat, sehingga lintas OS
 * (Windows/Linux) server pasti berjalan dalam mode produksi: tanpa Vite dev server, cookie Secure,
 * HSTS + CSP aktif, dan SESSION_SECRET wajib diisi (audit SEC-002 / SEC-009).
 */
process.env.NODE_ENV = 'production';
await import('../server.ts');
