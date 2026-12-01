import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FaceEngineUnavailableError } from './engine.ts';

/**
 * Enkripsi embedding wajah (data biometrik = data pribadi spesifik, UU PDP No. 27/2022).
 * AES-256-GCM; kunci 32 byte dari env FACE_DATA_KEY (base64 atau hex 64 karakter).
 *  - Production: FACE_DATA_KEY WAJIB; tanpa itu fitur wajah menolak (503), aplikasi lain tetap jalan.
 *  - Dev: bila kosong, kunci acak dibuat sekali di data/face-data.key (folder data/ diblokir dari dev server).
 *  - Test: kunci acak per proses.
 * Kunci hilang = semua pendaftaran wajah harus diulang (embedding tidak bisa didekripsi).
 */

let cachedKey: Buffer | null = null;

function parseKey(raw: string): Buffer | null {
  const value = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(value)) return Buffer.from(value, 'hex');
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 32 ? decoded : null;
}

export function faceDataKey(): Buffer {
  if (cachedKey) return cachedKey;
  const fromEnv = process.env.FACE_DATA_KEY?.trim();
  if (fromEnv) {
    const key = parseKey(fromEnv);
    if (!key) throw new FaceEngineUnavailableError('FACE_DATA_KEY tidak valid (harus 32 byte: base64 atau hex 64 karakter).');
    cachedKey = key;
    return key;
  }
  if (process.env.NODE_TEST_CONTEXT) {
    cachedKey = crypto.randomBytes(32);
    return cachedKey;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new FaceEngineUnavailableError('Fitur wajah belum dikonfigurasi: atur FACE_DATA_KEY di server.');
  }
  const file = path.join(process.cwd(), 'data', 'face-data.key');
  if (fs.existsSync(file)) {
    const key = parseKey(fs.readFileSync(file, 'utf8'));
    if (!key) throw new FaceEngineUnavailableError('data/face-data.key rusak.');
    cachedKey = key;
    return key;
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, key.toString('base64'), { mode: 0o600 });
  console.warn('[face] FACE_DATA_KEY kosong → kunci dev dibuat di data/face-data.key. Untuk production atur FACE_DATA_KEY.');
  cachedKey = key;
  return key;
}

/** Enkripsi daftar embedding → "v1.<iv>.<tag>.<ciphertext>" (base64url). */
export function encryptEmbeddings(embeddings: ArrayLike<number>[]): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', faceDataKey(), iv);
  const payload = Buffer.from(JSON.stringify(embeddings.map((vector) => Array.from(vector, (value) => Math.round(value * 1e6) / 1e6))));
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), ciphertext].map((part) => (typeof part === 'string' ? part : part.toString('base64url'))).join('.');
}

export function decryptEmbeddings(value: string): number[][] {
  const [version, iv, tag, ciphertext] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext) throw new Error('Format embedding tidak dikenal.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', faceDataKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]);
  return JSON.parse(plain.toString('utf8')) as number[][];
}

/** Hanya untuk test. */
export function resetFaceDataKeyForTests(): void {
  cachedKey = null;
}
