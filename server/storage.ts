import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

export interface StoredFileMeta {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  provider: 'cloudinary' | 'local';
}

export interface StoredPublicImageMeta {
  publicUrl: string;
  mimeType: string;
  sizeBytes: number;
  provider: 'cloudinary' | 'local';
}

export interface StorageAdapter {
  readonly driverName: 'cloudinary' | 'local';
  savePrivateFile(params: {
    folder: string;
    originalName: string;
    mimeType: string;
    base64Data: string;
    maxBytes?: number;
  }): Promise<StoredFileMeta>;
  readPrivateFile(storageKey: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
  /** Hapus berkas privat (idempoten: berkas yang sudah tidak ada dianggap sukses). */
  deletePrivateFile(storageKey: string): Promise<void>;
  savePublicImage(params: {
    folder: string;
    originalName: string;
    mimeType: string;
    base64Data: string;
    maxBytes?: number;
  }): Promise<StoredPublicImageMeta>;
  readPublicImage(storageKey: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

/**
 * Audit SEC-012: kegagalan layanan penyimpanan (Cloudinary/konfigurasi) TIDAK boleh membocorkan detail ke klien.
 * Detail dicatat di log server; pesan untuk pengguna selalu generik. Galat validasi berkas (format/ukuran)
 * tetap memakai Error biasa karena memang perlu ditampilkan ke pengguna.
 */
export const STORAGE_UNAVAILABLE_MESSAGE = 'Penyimpanan berkas sedang bermasalah. Silakan coba lagi beberapa saat lagi.';
export class StorageServiceError extends Error {
  constructor(logContext: string, detail?: unknown) {
    super(STORAGE_UNAVAILABLE_MESSAGE);
    this.name = 'StorageServiceError';
    console.error(`[StorageError] ${logContext}`, detail instanceof Error ? detail.message : detail ?? '');
  }
}

async function cloudinaryFetch(context: string, input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    throw new StorageServiceError(`${context}: koneksi gagal`, error);
  }
}

function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  return false;
}

function validateAndDecodeUpload(params: {
  mimeType: string;
  base64Data: string;
  maxBytes?: number;
}): { buffer: Buffer; cleanMime: string } {
  const cleanMime = params.mimeType.toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(cleanMime)) {
    throw new Error('Format file tidak diizinkan. Gunakan PDF, JPG, atau PNG.');
  }

  const stripped = params.base64Data.includes(',')
    ? params.base64Data.split(',')[1]
    : params.base64Data;
  const buffer = Buffer.from(stripped, 'base64');

  const limit = params.maxBytes ?? 5 * 1024 * 1024;
  if (buffer.length === 0 || buffer.length > limit) {
    throw new Error(`Ukuran file harus antara 1 byte dan ${Math.round(limit / (1024 * 1024))} MB.`);
  }

  if (!verifyMagicBytes(buffer, cleanMime)) {
    throw new Error('Konten file tidak sesuai dengan tipe dokumen yang dinyatakan.');
  }

  return { buffer, cleanMime };
}

export function createCloudinarySignature(
  params: Record<string, string | number>,
  apiSecret: string
): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');
}

export function hasCloudinaryCredentials(env = process.env): boolean {
  return Boolean(
    env.CLOUDINARY_CLOUD_NAME?.trim() &&
      env.CLOUDINARY_API_KEY?.trim() &&
      env.CLOUDINARY_API_SECRET?.trim()
  );
}

/**
 * Lokasi penyimpanan lokal. Bisa diatur lewat PRIVATE_STORAGE_DIR / PUBLIC_UPLOADS_DIR.
 * Saat dijalankan oleh test runner Node (NODE_TEST_CONTEXT), default-nya folder sementara sistem
 * sehingga test TIDAK PERNAH menulis berkas uji ke private_storage/public_uploads milik aplikasi.
 */
function defaultStorageRoot(): string {
  return process.env.NODE_TEST_CONTEXT ? path.join(os.tmpdir(), 'hck-test-storage') : process.cwd();
}
export function privateStorageDir(): string {
  return path.resolve(process.env.PRIVATE_STORAGE_DIR || path.join(defaultStorageRoot(), 'private_storage'));
}
export function publicUploadsDir(): string {
  return path.resolve(process.env.PUBLIC_UPLOADS_DIR || path.join(defaultStorageRoot(), 'public_uploads'));
}

class LocalPrivateStorageAdapter implements StorageAdapter {
  readonly driverName = 'local' as const;
  private baseDir: string;
  private publicImagesDir: string;

  constructor() {
    this.baseDir = privateStorageDir();
    this.publicImagesDir = publicUploadsDir();
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
    if (!fs.existsSync(this.publicImagesDir)) {
      fs.mkdirSync(this.publicImagesDir, { recursive: true });
    }
  }

  async savePrivateFile(params: {
    folder: string;
    originalName: string;
    mimeType: string;
    base64Data: string;
    maxBytes?: number;
  }): Promise<StoredFileMeta> {
    const { buffer, cleanMime } = validateAndDecodeUpload(params);

    const safeFolder = params.folder.replace(/[^a-zA-Z0-9_-]/g, '');
    const targetDir = path.join(this.baseDir, safeFolder);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const ext =
      cleanMime === 'application/pdf'
        ? '.pdf'
        : cleanMime === 'image/png'
          ? '.png'
          : '.jpg';
    const fileId = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    const storageKey = `${safeFolder}/${fileId}`;
    const fullPath = path.join(this.baseDir, storageKey);
    try {
      fs.writeFileSync(fullPath, buffer);
    } catch (error) {
      throw new StorageServiceError('Gagal menulis berkas privat lokal', error);
    }

    return {
      storageKey,
      mimeType: cleanMime,
      sizeBytes: buffer.length,
      provider: 'local',
    };
  }

  async readPrivateFile(storageKey: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.resolve(this.baseDir, normalized);
    // Audit SEC-017: wajib berada DI DALAM folder (dengan pemisah), bukan sekadar berawalan sama.
    if (!fullPath.startsWith(`${this.baseDir}${path.sep}`) || !fs.existsSync(fullPath)) {
      return null;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mimeType =
      ext === '.pdf'
        ? 'application/pdf'
        : ext === '.png'
          ? 'image/png'
          : 'image/jpeg';
    return {
      buffer: fs.readFileSync(fullPath),
      mimeType,
    };
  }

  async deletePrivateFile(storageKey: string): Promise<void> {
    const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.resolve(this.baseDir, normalized);
    if (!fullPath.startsWith(`${this.baseDir}${path.sep}`)) return;
    try {
      fs.rmSync(fullPath, { force: true });
    } catch (error) {
      throw new StorageServiceError('Gagal menghapus berkas privat lokal', error);
    }
  }

  async savePublicImage(params: {
    folder: string;
    originalName: string;
    mimeType: string;
    base64Data: string;
    maxBytes?: number;
  }): Promise<StoredPublicImageMeta> {
    const { buffer, cleanMime } = validateAndDecodeUpload(params);
    if (!cleanMime.startsWith('image/')) {
      throw new Error('Unggah gambar hanya mendukung format JPG atau PNG.');
    }

    const safeFolder = params.folder.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeFolder) throw new Error('Folder gambar tidak valid.');
    const targetDir = path.join(this.publicImagesDir, safeFolder);
    fs.mkdirSync(targetDir, { recursive: true });
    const ext = cleanMime === 'image/png' ? '.png' : '.jpg';
    const fileName = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    try {
      fs.writeFileSync(path.join(targetDir, fileName), buffer);
    } catch (error) {
      throw new StorageServiceError('Gagal menulis gambar publik lokal', error);
    }

    return {
      publicUrl: `/api/public/media/${safeFolder}/${fileName}`,
      mimeType: cleanMime,
      sizeBytes: buffer.length,
      provider: 'local',
    };
  }

  async readPublicImage(storageKey: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const normalized = path.normalize(storageKey);
    const fullPath = path.resolve(this.publicImagesDir, normalized);
    if (
      !fullPath.startsWith(`${this.publicImagesDir}${path.sep}`) ||
      !fs.existsSync(fullPath)
    ) {
      return null;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : null;
    if (!mimeType) return null;
    return { buffer: fs.readFileSync(fullPath), mimeType };
  }
}

class CloudinaryStorageAdapter implements StorageAdapter {
  readonly driverName = 'cloudinary' as const;
  private localFallback = new LocalPrivateStorageAdapter();

  private getCredentials() {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() || '';
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim() || '';
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() || '';
    if (!cloudName || !apiKey || !apiSecret) {
      throw new StorageServiceError('Kredensial Cloudinary (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) belum lengkap.');
    }
    return { cloudName, apiKey, apiSecret };
  }

  async savePrivateFile(params: {
    folder: string;
    originalName: string;
    mimeType: string;
    base64Data: string;
    maxBytes?: number;
  }): Promise<StoredFileMeta> {
    const { buffer, cleanMime } = validateAndDecodeUpload(params);
    const { cloudName, apiKey, apiSecret } = this.getCredentials();

    const safeFolder = `hck_private/${params.folder.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const publicId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const resourceType = cleanMime === 'application/pdf' ? 'raw' : 'image';

    const signature = createCloudinarySignature(
      {
        folder: safeFolder,
        public_id: publicId,
        timestamp,
        type: 'authenticated',
      },
      apiSecret
    );

    const form = new FormData();
    const dataUri = `data:${cleanMime};base64,${buffer.toString('base64')}`;
    form.append('file', dataUri);
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', safeFolder);
    form.append('public_id', publicId);
    form.append('type', 'authenticated');
    form.append('signature', signature);

    const resp = await cloudinaryFetch(
      'Upload privat Cloudinary',
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`,
      {
        method: 'POST',
        body: form,
      }
    );

    if (!resp.ok) {
      throw new StorageServiceError(`Upload privat Cloudinary gagal (${resp.status})`, (await resp.text().catch(() => '')).slice(0, 500));
    }

    const uploaded = (await resp.json()) as {
      public_id: string;
      resource_type?: string;
      bytes?: number;
    };

    return {
      storageKey: `cloudinary:${uploaded.resource_type || resourceType}:${cleanMime}:${uploaded.public_id}`,
      mimeType: cleanMime,
      sizeBytes: uploaded.bytes || buffer.length,
      provider: 'cloudinary',
    };
  }

  async readPrivateFile(storageKey: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    if (!storageKey.startsWith('cloudinary:')) {
      return this.localFallback.readPrivateFile(storageKey);
    }

    const parts = storageKey.split(':');
    if (parts.length < 4) return null;
    const [, resourceType, mimeType, ...publicIdParts] = parts;
    const publicId = publicIdParts.join(':');
    const { cloudName, apiKey, apiSecret } = this.getCredentials();

    const timestamp = Math.floor(Date.now() / 1000);
    const format =
      mimeType === 'application/pdf'
        ? 'pdf'
        : mimeType === 'image/png'
          ? 'png'
          : 'jpg';

    const signature = createCloudinarySignature(
      {
        format,
        public_id: publicId,
        timestamp,
        type: 'authenticated',
      },
      apiSecret
    );

    const url = new URL(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${encodeURIComponent(resourceType)}/download`
    );
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('public_id', publicId);
    url.searchParams.set('format', format);
    url.searchParams.set('type', 'authenticated');
    url.searchParams.set('timestamp', String(timestamp));
    url.searchParams.set('signature', signature);

    const resp = await cloudinaryFetch('Unduh berkas privat Cloudinary', url.toString());
    if (!resp.ok) return null;
    const arr = await resp.arrayBuffer();
    return {
      buffer: Buffer.from(arr),
      mimeType,
    };
  }

  async deletePrivateFile(storageKey: string): Promise<void> {
    if (!storageKey.startsWith('cloudinary:')) return this.localFallback.deletePrivateFile(storageKey);
    const [, resourceType, , ...publicIdParts] = storageKey.split(':');
    const publicId = publicIdParts.join(':');
    if (!resourceType || !publicId) return;
    const { cloudName, apiKey, apiSecret } = this.getCredentials();
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createCloudinarySignature({ public_id: publicId, timestamp, type: 'authenticated' }, apiSecret);
    const form = new FormData();
    form.append('public_id', publicId);
    form.append('type', 'authenticated');
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('signature', signature);
    const resp = await cloudinaryFetch(
      'Hapus berkas privat Cloudinary',
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${encodeURIComponent(resourceType)}/destroy`,
      { method: 'POST', body: form }
    );
    if (!resp.ok) throw new StorageServiceError(`Hapus berkas privat Cloudinary gagal (${resp.status})`, (await resp.text().catch(() => '')).slice(0, 300));
  }

  async savePublicImage(params: {
    folder: string;
    originalName: string;
    mimeType: string;
    base64Data: string;
    maxBytes?: number;
  }): Promise<StoredPublicImageMeta> {
    const { buffer, cleanMime } = validateAndDecodeUpload(params);
    if (!cleanMime.startsWith('image/')) {
      throw new Error('Unggah gambar hanya mendukung format JPG atau PNG.');
    }
    const { cloudName, apiKey, apiSecret } = this.getCredentials();
    const folder = `hck_public/${params.folder.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const publicId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createCloudinarySignature(
      { folder, public_id: publicId, timestamp, type: 'upload' },
      apiSecret
    );
    const form = new FormData();
    form.append('file', `data:${cleanMime};base64,${buffer.toString('base64')}`);
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('public_id', publicId);
    form.append('type', 'upload');
    form.append('signature', signature);

    const response = await cloudinaryFetch(
      'Upload gambar publik Cloudinary',
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
      { method: 'POST', body: form }
    );
    if (!response.ok) {
      throw new StorageServiceError(`Upload gambar publik Cloudinary gagal (${response.status})`, (await response.text().catch(() => '')).slice(0, 500));
    }
    const uploaded = (await response.json()) as { secure_url?: string; bytes?: number };
    if (!uploaded.secure_url) throw new StorageServiceError('Cloudinary tidak mengembalikan alamat gambar.');
    return {
      publicUrl: uploaded.secure_url,
      mimeType: cleanMime,
      sizeBytes: uploaded.bytes || buffer.length,
      provider: 'cloudinary',
    };
  }

  async readPublicImage(storageKey: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    return this.localFallback.readPublicImage(storageKey);
  }
}

export function createStorageAdapter(env = process.env): StorageAdapter {
  const driver = (env.STORAGE_DRIVER || '').toLowerCase();
  if (hasCloudinaryCredentials(env) && driver !== 'local') {
    return new CloudinaryStorageAdapter();
  }
  return new LocalPrivateStorageAdapter();
}

export const storageAdapter: StorageAdapter = createStorageAdapter();
