import type { NextFunction, Request, Response } from 'express';

/**
 * Mode dev: Vite menyajikan dependensi pra-bundel (/node_modules/.vite/deps) dengan
 * `Cache-Control: max-age=31536000,immutable`. Bila cache optimasi dibangun ulang dengan hash URL yang sama,
 * browser (terbukti di Edge) tetap memakai file lama → dua salinan React → "Invalid hook call" /
 * "reading 'useContext'" di dasbor admin. Middleware ini memaksa browser memvalidasi ulang (ETag → 304 murah)
 * sehingga file usang tidak pernah dipakai. Hanya dipasang di mode dev.
 */
export function devDepsRevalidate(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/node_modules/.vite/')) {
    const setHeader = res.setHeader.bind(res);
    res.setHeader = ((name: string, value: number | string | readonly string[]) =>
      setHeader(name, name.toLowerCase() === 'cache-control' ? 'no-cache' : value)) as typeof res.setHeader;
    setHeader('Cache-Control', 'no-cache');
  }
  next();
}

const VITE_CLIENT_CONNECT = 'transport.connect(createHMRHandler(handleMessage));';
const VITE_FORWARD_CONSOLE = /const forwardConsole = \{"enabled":true/;

/**
 * Mode dev tanpa HMR: klien Vite 8 (/@vite/client) TETAP mencoba membuka WebSocket ke port 24678 walau
 * `server.hmr/ws = false`, sehingga console penuh "WebSocket connection ... failed" dan "Failed to send error to
 * Vite server" (forwardConsole). Fungsi ini menonaktifkan sambungan & penerusan console di kode klien.
 * Mengembalikan null bila pola kode Vite berubah (versi baru) → klien asli dipakai apa adanya.
 */
export function disableViteClientConnection(code: string): string | null {
  if (code.split(VITE_CLIENT_CONNECT).length !== 2) return null;
  return code
    .replace(VITE_CLIENT_CONNECT, '/* HMR nonaktif (server.ts): tanpa WebSocket ke dev server */')
    .replace(VITE_FORWARD_CONSOLE, 'const forwardConsole = {"enabled":false');
}
