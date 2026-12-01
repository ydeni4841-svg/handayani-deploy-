import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { InferenceSession as OrtSession, Tensor as OrtTensor } from 'onnxruntime-node';

/**
 * Mesin face recognition sisi server (sumber kebenaran; hasil browser tidak pernah dipercaya).
 *
 *   JPEG → sharp (rotasi EXIF, RGB mentah, maks 1280 px)
 *        → YuNet 2023mar   : kotak wajah + 5 landmark (mata kanan, mata kiri, hidung, mulut kanan, mulut kiri)
 *        → SFace 2021dec   : wajah di-align (similarity transform ke template 112×112) → embedding 128-d (L2-normal)
 *        → MiniFASNet V2   : crop ×2,7 → 80×80 → probabilitas "wajah asli" (anti-spoof pasif)
 *        → yaw             : posisi hidung terhadap titik tengah mata (untuk tantangan toleh kiri/kanan)
 *
 * Model diunduh `npm run face:models` ke server/face/models/. Bila belum ada → FaceEngineUnavailableError (HTTP 503).
 */

export const FACE_MODEL_DIR = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1')), 'models');
const MODEL_FILES = {
  detector: 'face_detection_yunet_2023mar.onnx',
  recognizer: 'face_recognition_sface_2021dec.onnx',
  antiSpoof: 'minifasnet_v2.onnx',
} as const;

const DETECTOR_SIZE = 640;
const DETECTOR_SCORE_THRESHOLD = 0.6;
const DETECTOR_NMS_IOU = 0.3;
const MAX_DECODE_SIDE = 1280;
/** Template landmark SFace/ArcFace 112×112 (urutan sama dengan keluaran YuNet). */
const ALIGN_TEMPLATE: Array<[number, number]> = [
  [38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041],
];
const ANTI_SPOOF_SCALE = 2.7;
const ANTI_SPOOF_SIZE = 80;

export class FaceEngineUnavailableError extends Error {
  constructor(message = 'Fitur pengenalan wajah belum siap di server (model belum terpasang).') {
    super(message);
    this.name = 'FaceEngineUnavailableError';
  }
}

export class FaceImageError extends Error {
  constructor(message = 'Foto tidak dapat dibaca. Ambil ulang foto wajah Anda.') {
    super(message);
    this.name = 'FaceImageError';
  }
}

export interface DetectedFace {
  /** x, y, lebar, tinggi dalam piksel gambar yang didekode. */
  box: [number, number, number, number];
  landmarks: Array<[number, number]>;
  score: number;
}

export interface FaceAnalysis {
  width: number;
  height: number;
  faceCount: number;
  /** Wajah terbesar (bila ada). */
  face?: DetectedFace;
  /** (hidung.x − tengah-mata.x) / jarak mata, pada gambar ASLI (tidak dicerminkan). Positif = pengguna menoleh ke kiri-nya. */
  yaw?: number;
  /** Lebar wajah / lebar gambar. */
  faceWidthRatio?: number;
  embedding?: Float32Array;
  /** Probabilitas wajah asli 0–1 (MiniFASNet). */
  liveScore?: number;
}

export interface FaceEngine {
  analyze(image: Buffer): Promise<FaceAnalysis>;
}

// ---------------------------------------------------------------- utilitas murni (diuji terpisah)
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function l2Normalize(vector: ArrayLike<number>): Float32Array {
  let norm = 0;
  for (let i = 0; i < vector.length; i += 1) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm) || 1;
  const out = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i += 1) out[i] = vector[i] / norm;
  return out;
}

/**
 * Posisi hidung sepanjang garis mata (dinormalkan jarak mata). Diproyeksikan ke arah mata kanan→kiri sehingga
 * kepala yang miring (roll) tidak mengubah hasil; tanpa roll sama dengan (hidung.x − tengah-mata.x) / jarak mata.
 */
export function yawRatio(landmarks: Array<[number, number]>): number {
  const [rightEye, leftEye, nose] = landmarks;
  const ex = leftEye[0] - rightEye[0];
  const ey = leftEye[1] - rightEye[1];
  const lengthSquared = ex * ex + ey * ey || 1;
  const nx = nose[0] - (rightEye[0] + leftEye[0]) / 2;
  const ny = nose[1] - (rightEye[1] + leftEye[1]) / 2;
  return (nx * ex + ny * ey) / lengthSquared;
}

/** Similarity transform kuadrat-terkecil (tanpa refleksi) src → dst: dst = [[a,−b],[b,a]]·src + [tx,ty]. */
export function estimateSimilarity(src: Array<[number, number]>, dst: Array<[number, number]>) {
  const n = src.length;
  const ms = [0, 0];
  const md = [0, 0];
  for (let i = 0; i < n; i += 1) {
    ms[0] += src[i][0] / n; ms[1] += src[i][1] / n;
    md[0] += dst[i][0] / n; md[1] += dst[i][1] / n;
  }
  let num1 = 0;
  let num2 = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const sx = src[i][0] - ms[0];
    const sy = src[i][1] - ms[1];
    const dx = dst[i][0] - md[0];
    const dy = dst[i][1] - md[1];
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = den ? num1 / den : 1;
  const b = den ? num2 / den : 0;
  return { a, b, tx: md[0] - (a * ms[0] - b * ms[1]), ty: md[1] - (b * ms[0] + a * ms[1]) };
}

interface RgbImage { data: Buffer; width: number; height: number }

function sampleBilinear(image: RgbImage, x: number, y: number, out: number[]): void {
  const { data, width, height } = image;
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) {
    out[0] = 0; out[1] = 0; out[2] = 0;
    return;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const fx = x - x0;
  const fy = y - y0;
  for (let c = 0; c < 3; c += 1) {
    const p00 = data[(y0 * width + x0) * 3 + c];
    const p01 = data[(y0 * width + x1) * 3 + c];
    const p10 = data[(y1 * width + x0) * 3 + c];
    const p11 = data[(y1 * width + x1) * 3 + c];
    out[c] = (p00 * (1 - fx) + p01 * fx) * (1 - fy) + (p10 * (1 - fx) + p11 * fx) * fy;
  }
}

function iou(a: DetectedFace, b: DetectedFace): number {
  const [ax, ay, aw, ah] = a.box;
  const [bx, by, bw, bh] = b.box;
  const ix = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const iy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  const inter = ix * iy;
  return inter / (aw * ah + bw * bh - inter || 1);
}

// ---------------------------------------------------------------- mesin ONNX
type Ort = typeof import('onnxruntime-node');

class OnnxFaceEngine implements FaceEngine {
  private loading: Promise<{ ort: Ort; detector: OrtSession; recognizer: OrtSession; antiSpoof: OrtSession }> | null = null;

  private load() {
    if (!this.loading) {
      this.loading = (async () => {
        const missing = Object.values(MODEL_FILES).filter((file) => !fs.existsSync(path.join(FACE_MODEL_DIR, file)));
        if (missing.length) throw new FaceEngineUnavailableError();
        const ort = await import('onnxruntime-node');
        // logSeverityLevel 3 = error saja (model YuNet memicu peringatan initializer yang tidak berbahaya).
        const options = { logSeverityLevel: 3 as const, graphOptimizationLevel: 'all' as const };
        const [detector, recognizer, antiSpoof] = await Promise.all([
          ort.InferenceSession.create(path.join(FACE_MODEL_DIR, MODEL_FILES.detector), options),
          ort.InferenceSession.create(path.join(FACE_MODEL_DIR, MODEL_FILES.recognizer), options),
          ort.InferenceSession.create(path.join(FACE_MODEL_DIR, MODEL_FILES.antiSpoof), options),
        ]);
        return { ort, detector, recognizer, antiSpoof };
      })().catch((error) => {
        this.loading = null;
        if (error instanceof FaceEngineUnavailableError) throw error;
        console.error('[FaceEngine] gagal memuat model:', error instanceof Error ? error.message : error);
        throw new FaceEngineUnavailableError('Mesin pengenalan wajah gagal dimuat di server.');
      });
    }
    return this.loading;
  }

  private async decode(buffer: Buffer): Promise<RgbImage> {
    try {
      const { data, info } = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: MAX_DECODE_SIDE, height: MAX_DECODE_SIDE, fit: 'inside', withoutEnlargement: true })
        .removeAlpha()
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (info.channels !== 3) throw new Error(`channels=${info.channels}`);
      return { data, width: info.width, height: info.height };
    } catch {
      throw new FaceImageError();
    }
  }

  private async detect(ort: Ort, session: OrtSession, image: RgbImage): Promise<DetectedFace[]> {
    const scale = DETECTOR_SIZE / Math.max(image.width, image.height);
    const scaledW = Math.max(1, Math.round(image.width * scale));
    const scaledH = Math.max(1, Math.round(image.height * scale));
    const scaled = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
      .resize(scaledW, scaledH, { fit: 'fill' })
      .raw()
      .toBuffer();
    const plane = DETECTOR_SIZE * DETECTOR_SIZE;
    const input = new Float32Array(3 * plane); // BGR, 0–255, sisa = 0 (padding kanan/bawah)
    for (let y = 0; y < scaledH; y += 1) {
      for (let x = 0; x < scaledW; x += 1) {
        const src = (y * scaledW + x) * 3;
        const dst = y * DETECTOR_SIZE + x;
        input[dst] = scaled[src + 2];
        input[plane + dst] = scaled[src + 1];
        input[2 * plane + dst] = scaled[src];
      }
    }
    const outputs = await session.run({ input: new ort.Tensor('float32', input, [1, 3, DETECTOR_SIZE, DETECTOR_SIZE]) });
    const faces: DetectedFace[] = [];
    for (const stride of [8, 16, 32]) {
      const cls = outputs[`cls_${stride}`].data as Float32Array;
      const obj = outputs[`obj_${stride}`].data as Float32Array;
      const bbox = outputs[`bbox_${stride}`].data as Float32Array;
      const kps = outputs[`kps_${stride}`].data as Float32Array;
      const cols = DETECTOR_SIZE / stride;
      for (let idx = 0; idx < cls.length; idx += 1) {
        const score = Math.sqrt(Math.min(1, Math.max(0, cls[idx])) * Math.min(1, Math.max(0, obj[idx])));
        if (score < DETECTOR_SCORE_THRESHOLD) continue;
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        const cx = (col + bbox[idx * 4]) * stride;
        const cy = (row + bbox[idx * 4 + 1]) * stride;
        const w = Math.exp(bbox[idx * 4 + 2]) * stride;
        const h = Math.exp(bbox[idx * 4 + 3]) * stride;
        const landmarks: Array<[number, number]> = [];
        for (let n = 0; n < 5; n += 1) {
          landmarks.push([((kps[idx * 10 + 2 * n] + col) * stride) / scale, ((kps[idx * 10 + 2 * n + 1] + row) * stride) / scale]);
        }
        faces.push({ box: [(cx - w / 2) / scale, (cy - h / 2) / scale, w / scale, h / scale], landmarks, score });
      }
    }
    faces.sort((a, b) => b.score - a.score);
    const kept: DetectedFace[] = [];
    for (const face of faces) if (kept.every((other) => iou(face, other) < DETECTOR_NMS_IOU)) kept.push(face);
    return kept;
  }

  private async embed(ort: Ort, session: OrtSession, image: RgbImage, face: DetectedFace): Promise<Float32Array> {
    const { a, b, tx, ty } = estimateSimilarity(face.landmarks, ALIGN_TEMPLATE);
    const det = a * a + b * b || 1;
    const size = 112;
    const plane = size * size;
    const input = new Float32Array(3 * plane); // RGB, 0–255 (blobFromImage swapRB=true)
    const pixel = [0, 0, 0];
    for (let v = 0; v < size; v += 1) {
      for (let u = 0; u < size; u += 1) {
        const du = u - tx;
        const dv = v - ty;
        sampleBilinear(image, (a * du + b * dv) / det, (-b * du + a * dv) / det, pixel);
        const i = v * size + u;
        input[i] = pixel[0];
        input[plane + i] = pixel[1];
        input[2 * plane + i] = pixel[2];
      }
    }
    const output = await session.run({ data: new ort.Tensor('float32', input, [1, 3, size, size]) });
    return l2Normalize(output.fc1.data as Float32Array);
  }

  private async liveness(ort: Ort, session: OrtSession, image: RgbImage, face: DetectedFace): Promise<number> {
    const [x, y, w, h] = face.box;
    const scale = Math.min((image.height - 1) / h, (image.width - 1) / w, ANTI_SPOOF_SCALE);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const x1 = Math.max(0, Math.floor(cx - (w * scale) / 2));
    const y1 = Math.max(0, Math.floor(cy - (h * scale) / 2));
    const x2 = Math.min(image.width - 1, Math.floor(cx + (w * scale) / 2));
    const y2 = Math.min(image.height - 1, Math.floor(cy + (h * scale) / 2));
    const cropW = Math.max(1, x2 - x1 + 1);
    const cropH = Math.max(1, y2 - y1 + 1);
    const resized = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
      .extract({ left: x1, top: y1, width: Math.min(cropW, image.width - x1), height: Math.min(cropH, image.height - y1) })
      .resize(ANTI_SPOOF_SIZE, ANTI_SPOOF_SIZE, { fit: 'fill' })
      .raw()
      .toBuffer();
    const plane = ANTI_SPOOF_SIZE * ANTI_SPOOF_SIZE;
    const input = new Float32Array(3 * plane); // BGR, 0–255
    for (let i = 0; i < plane; i += 1) {
      input[i] = resized[i * 3 + 2];
      input[plane + i] = resized[i * 3 + 1];
      input[2 * plane + i] = resized[i * 3];
    }
    const output = await session.run({ input: new ort.Tensor('float32', input, [1, 3, ANTI_SPOOF_SIZE, ANTI_SPOOF_SIZE]) });
    const logits = Array.from((Object.values(output)[0] as OrtTensor).data as Float32Array);
    const max = Math.max(...logits);
    const exps = logits.map((value) => Math.exp(value - max));
    const sum = exps.reduce((total, value) => total + value, 0);
    return exps[1] / sum; // kelas 1 = wajah asli
  }

  async analyze(buffer: Buffer): Promise<FaceAnalysis> {
    const { ort, detector, recognizer, antiSpoof } = await this.load();
    const image = await this.decode(buffer);
    const faces = await this.detect(ort, detector, image);
    const result: FaceAnalysis = { width: image.width, height: image.height, faceCount: faces.length };
    if (!faces.length) return result;
    const face = faces.reduce((largest, current) => (current.box[2] * current.box[3] > largest.box[2] * largest.box[3] ? current : largest));
    result.face = face;
    result.yaw = yawRatio(face.landmarks);
    result.faceWidthRatio = face.box[2] / image.width;
    result.embedding = await this.embed(ort, recognizer, image, face);
    result.liveScore = await this.liveness(ort, antiSpoof, image, face);
    return result;
  }
}

let engine: FaceEngine = new OnnxFaceEngine();

export function getFaceEngine(): FaceEngine {
  return engine;
}

/** Hanya untuk test: ganti mesin dengan tiruan deterministik. `null` = kembali ke ONNX. */
export function setFaceEngineForTests(next: FaceEngine | null): void {
  engine = next ?? new OnnxFaceEngine();
}

export function faceModelsInstalled(): boolean {
  return Object.values(MODEL_FILES).every((file) => fs.existsSync(path.join(FACE_MODEL_DIR, file)));
}
