/**
 * Persiapan berkas unggahan dari browser (terutama HP).
 *
 * Masalah yang ditangani:
 * - Foto kamera HP besar (3–12 MB) → dikompres otomatis: sisi terpanjang ≤ 2000 px, JPEG.
 * - Jenis berkas kosong (dari WhatsApp/Drive/pengelola file) → ditebak dari ekstensi.
 * - Foto HEIC/HEIF/WebP → dikonversi ke JPEG bila browser bisa membacanya (Safari/iOS bisa);
 *   bila tidak, pesan yang jelas cara mengatasinya.
 * - PDF tidak bisa dikompres di browser → batas ukuran dengan pesan jelas.
 */

export interface PreparedUpload {
  originalName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  /** Data URL lengkap: "data:<mime>;base64,...." */
  dataUrl: string;
  /** Base64 tanpa awalan data URL. */
  base64Data: string;
  sizeBytes: number;
}

export interface PrepareOptions {
  /** Batas ukuran SETELAH kompresi. */
  maxBytes: number;
  allowPdf?: boolean;
  /** Sisi terpanjang gambar hasil kompresi (px). */
  maxDimension?: number;
  /** Label untuk pesan galat, mis. "Foto profil". */
  label?: string;
  /** Foto dikonversi menjadi PDF satu halaman (untuk berkas yang wajib PDF). */
  imagesToPdf?: boolean;
}

const EXTENSION_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', pdf: 'application/pdf',
  heic: 'image/heic', heif: 'image/heif', webp: 'image/webp',
};
const CONVERTIBLE_IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
/** Gambar sekecil ini dibiarkan apa adanya (tanpa kompresi ulang). */
const KEEP_AS_IS_BYTES = 1024 * 1024;

export const UPLOAD_ACCEPT_IMAGES = 'image/*,.jpg,.jpeg,.png,.heic,.heif,.webp';
export const UPLOAD_ACCEPT_DOCUMENTS = 'image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.heic,.heif,.webp';

export function detectFileType(file: Pick<File, 'type' | 'name'>): string {
  const type = (file.type || '').toLowerCase();
  if (type && type !== 'application/octet-stream') return type === 'image/jpg' ? 'image/jpeg' : type;
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  return EXTENSION_TYPES[extension] || type;
}

const formatMb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Berkas tidak dapat dibaca. Coba pilih ulang berkasnya.'));
    reader.readAsDataURL(blob);
  });
}

async function decodeImage(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // lanjut ke <img> (mis. Safari lama)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('decode'));
      element.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), 'image/jpeg', quality);
  });
}

const textBytes = (text: string) => new TextEncoder().encode(text);

/**
 * Membungkus satu JPEG (baseline RGB, hasil kanvas) menjadi PDF satu halaman A4 tanpa pustaka tambahan.
 * Gambar diletakkan di tengah dengan margin, rasio aspek dipertahankan (filter DCTDecode = JPEG apa adanya).
 */
export function jpegToPdfBytes(jpeg: Uint8Array, width: number, height: number): Uint8Array {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 24;
  const scale = Math.min((pageWidth - margin * 2) / width, (pageHeight - margin * 2) / height);
  const drawWidth = +(width * scale).toFixed(2);
  const drawHeight = +(height * scale).toFixed(2);
  const x = +((pageWidth - drawWidth) / 2).toFixed(2);
  const y = +((pageHeight - drawHeight) / 2).toFixed(2);
  const content = `q ${drawWidth} 0 0 ${drawHeight} ${x} ${y} cm /Im0 Do Q`;
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array) => { parts.push(chunk); length += chunk.length; };
  const object = (id: number, chunks: Array<string | Uint8Array>) => {
    offsets[id] = length;
    push(textBytes(`${id} 0 obj\n`));
    for (const chunk of chunks) push(typeof chunk === 'string' ? textBytes(chunk) : chunk);
    push(textBytes('\nendobj\n'));
  };
  push(textBytes('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
  object(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  object(2, ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>']);
  object(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`]);
  object(4, [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream']);
  object(5, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
  const xrefOffset = length;
  push(textBytes(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`));
  push(textBytes(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));
  const out = new Uint8Array(length);
  let position = 0;
  for (const part of parts) { out.set(part, position); position += part.length; }
  return out;
}

async function compressImage(file: File, maxBytes: number, maxDimension: number): Promise<Blob> {
  return (await compressImageWithSize(file, maxBytes, maxDimension)).blob;
}

async function compressImageWithSize(file: File, maxBytes: number, maxDimension: number): Promise<{ blob: Blob; width: number; height: number }> {
  const decoded = await decodeImage(file);
  try {
    // Coba bertahap: resolusi & kualitas diturunkan sampai muat batas.
    const attempts: Array<[number, number]> = [[maxDimension, 0.85], [maxDimension, 0.72], [Math.round(maxDimension * 0.75), 0.7], [Math.round(maxDimension * 0.55), 0.65]];
    let last: { blob: Blob; width: number; height: number } | null = null;
    for (const [dimension, quality] of attempts) {
      const scale = Math.min(1, dimension / Math.max(decoded.width, decoded.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(decoded.width * scale));
      canvas.height = Math.max(1, Math.round(decoded.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('encode');
      // Latar putih: PNG transparan tidak menjadi hitam saat diubah ke JPEG.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
      last = { blob: await canvasToJpeg(canvas, quality), width: canvas.width, height: canvas.height };
      if (last.blob.size <= maxBytes) return last;
    }
    return last!;
  } finally {
    decoded.close();
  }
}

const toJpgName = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'foto'}.jpg`;

/** Validasi + kompresi berkas sebelum diunggah. Melempar Error berpesan jelas (Bahasa Indonesia). */
export async function prepareUploadFile(file: File, options: PrepareOptions): Promise<PreparedUpload> {
  const { maxBytes, allowPdf = false, maxDimension = 2000, label = 'Berkas', imagesToPdf = false } = options;
  const type = detectFileType(file);
  const allowedText = allowPdf ? 'foto (JPG/PNG) atau PDF' : 'foto JPG atau PNG';

  if (type === 'application/pdf') {
    if (!allowPdf) throw new Error(`${label} harus berupa ${allowedText}.`);
    if (file.size > maxBytes) {
      throw new Error(`Ukuran PDF ${formatMb(file.size)}, maksimal ${formatMb(maxBytes)}. Kompres PDF terlebih dahulu atau unggah fotonya saja.`);
    }
    const dataUrl = await readAsDataUrl(file);
    return { originalName: file.name, mimeType: 'application/pdf', dataUrl, base64Data: dataUrl.split(',')[1] || '', sizeBytes: file.size };
  }

  if (!CONVERTIBLE_IMAGES.includes(type)) {
    throw new Error(`${label} harus berupa ${allowedText}. Berkas "${file.name}" tidak didukung.`);
  }

  // Berkas wajib PDF: foto dikompres lalu dibungkus menjadi PDF satu halaman.
  if (imagesToPdf) {
    let compressedImage: { blob: Blob; width: number; height: number };
    try {
      compressedImage = await compressImageWithSize(file, Math.max(256 * 1024, maxBytes - 4096), maxDimension);
    } catch {
      if (type === 'image/heic' || type === 'image/heif') {
        throw new Error('Foto berformat HEIC belum bisa dibaca browser ini. Ubah format kamera HP ke JPG, atau unggah screenshot fotonya.');
      }
      throw new Error(`${label} tidak dapat dibaca. Coba ambil ulang fotonya atau pilih berkas lain.`);
    }
    const pdf = jpegToPdfBytes(new Uint8Array(await compressedImage.blob.arrayBuffer()), compressedImage.width, compressedImage.height);
    if (pdf.length > maxBytes) throw new Error(`${label} masih terlalu besar setelah dikompres (${formatMb(pdf.length)}, maksimal ${formatMb(maxBytes)}).`);
    const dataUrl = await readAsDataUrl(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
    return { originalName: `${file.name.replace(/\.[^.]+$/, '') || 'dokumen'}.pdf`, mimeType: 'application/pdf', dataUrl, base64Data: dataUrl.split(',')[1] || '', sizeBytes: pdf.length };
  }

  // JPG/PNG kecil: kirim apa adanya (kualitas asli).
  if ((type === 'image/jpeg' || type === 'image/png') && file.size <= Math.min(maxBytes, KEEP_AS_IS_BYTES)) {
    const dataUrl = await readAsDataUrl(file);
    return { originalName: file.name, mimeType: type, dataUrl, base64Data: dataUrl.split(',')[1] || '', sizeBytes: file.size };
  }

  let compressed: Blob;
  try {
    compressed = await compressImage(file, maxBytes, maxDimension);
  } catch {
    if (type === 'image/heic' || type === 'image/heif') {
      throw new Error('Foto berformat HEIC belum bisa dibaca browser ini. Ubah format kamera HP ke JPG (Kamera → Pengaturan → Format foto), atau unggah screenshot fotonya.');
    }
    throw new Error(`${label} tidak dapat dibaca. Coba ambil ulang fotonya atau pilih berkas lain.`);
  }
  if (compressed.size > maxBytes) {
    throw new Error(`${label} masih terlalu besar setelah dikompres (${formatMb(compressed.size)}, maksimal ${formatMb(maxBytes)}).`);
  }
  const dataUrl = await readAsDataUrl(compressed);
  return { originalName: toJpgName(file.name), mimeType: 'image/jpeg', dataUrl, base64Data: dataUrl.split(',')[1] || '', sizeBytes: compressed.size };
}
