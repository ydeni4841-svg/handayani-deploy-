/**
 * Helper kamera + MediaPipe Face Landmarker untuk absensi wajah (berjalan di browser).
 * Browser HANYA memandu pengguna & mengambil foto. Keputusan cocok/tidak, liveness, dan arah toleh
 * diverifikasi ulang oleh server; hasil di sini tidak pernah dipercaya server.
 *
 * Aset di-host sendiri (tanpa CDN): /vendor/mediapipe/wasm/* dan /vendor/mediapipe/face_landmarker.task
 * (disiapkan oleh `npm run face:models`).
 */
import type { FaceLandmarker as FaceLandmarkerType } from '@mediapipe/tasks-vision';

const WASM_BASE = '/vendor/mediapipe/wasm';
const MODEL_URL = '/vendor/mediapipe/face_landmarker.task';

let landmarkerPromise: Promise<FaceLandmarkerType> | null = null;

export function loadFaceLandmarker(): Promise<FaceLandmarkerType> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
      const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
      const create = (delegate: 'GPU' | 'CPU') =>
        FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numFaces: 2,
          outputFaceBlendshapes: true,
        });
      try {
        return await create('GPU');
      } catch {
        // HP kelas bawah / WebGL tidak tersedia → CPU (lebih lambat tapi jalan).
        return create('CPU');
      }
    })().catch((error) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
}

export class CameraError extends Error {}

export async function openFrontCamera(): Promise<MediaStream> {
  if (!window.isSecureContext) {
    throw new CameraError('Kamera hanya bisa dipakai lewat HTTPS. Buka website ini dengan alamat https://.');
  }
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('Browser ini tidak mendukung kamera. Gunakan Chrome atau Safari terbaru.');
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
  } catch (error) {
    const name = (error as DOMException)?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new CameraError('Izin kamera ditolak. Izinkan akses kamera di pengaturan browser, lalu coba lagi.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new CameraError('Kamera depan tidak ditemukan.');
    if (name === 'NotReadableError') throw new CameraError('Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.');
    throw new CameraError('Kamera tidak dapat dibuka.');
  }
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

export interface FaceFrameInfo {
  faceCount: number;
  /** Sama dengan server: (hidung.x − tengah-mata.x) / jarak mata pada gambar ASLI. Positif = menoleh ke kiri pengguna. */
  yaw: number;
  /** Lebar wajah / lebar video. */
  widthRatio: number;
  /** Pusat wajah (0–1) pada gambar asli. */
  centerX: number;
  centerY: number;
  blink: number;
}

type Point = { x: number; y: number };

export function analyzeLandmarks(landmarker: FaceLandmarkerType, video: HTMLVideoElement, timestamp: number): FaceFrameInfo | null {
  const result = landmarker.detectForVideo(video, timestamp);
  const faces = result.faceLandmarks || [];
  if (faces.length === 0) return null;
  const points = faces[0] as Point[];
  const w = video.videoWidth || 1;
  const h = video.videoHeight || 1;
  const px = (index: number) => ({ x: points[index].x * w, y: points[index].y * h });
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  // Mata kanan pengguna (sisi kiri gambar): 33/133; mata kiri: 263/362; ujung hidung: 1.
  const rightEye = mid(px(33), px(133));
  const leftEye = mid(px(263), px(362));
  const nose = px(1);
  const eyeMid = mid(rightEye, leftEye);
  // Proyeksi ke garis mata (tahan kepala miring) — rumus sama dengan server (yawRatio).
  const ex = leftEye.x - rightEye.x;
  const ey = leftEye.y - rightEye.y;
  const eyeLengthSquared = ex * ex + ey * ey || 1;
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  const categories = result.faceBlendshapes?.[0]?.categories || [];
  const score = (name: string) => categories.find((category) => category.categoryName === name)?.score ?? 0;
  return {
    faceCount: faces.length,
    yaw: ((nose.x - eyeMid.x) * ex + (nose.y - eyeMid.y) * ey) / eyeLengthSquared,
    widthRatio: maxX - minX,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    blink: Math.min(score('eyeBlinkLeft'), score('eyeBlinkRight')),
  };
}

/** Ambil frame video (TIDAK dicerminkan) → JPEG base64 (tanpa prefix data:), lebar maks 720 px. */
export function captureJpeg(video: HTMLVideoElement, maxWidth = 720, quality = 0.85): string {
  const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((video.videoWidth || 640) * scale);
  canvas.height = Math.round((video.videoHeight || 480) * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new CameraError('Gagal mengambil foto dari kamera.');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality).split(',')[1];
}

export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export function getDeviceLocation(timeoutMs = 20_000): Promise<DeviceLocation> {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext) return reject(new Error('Lokasi GPS hanya bisa dipakai lewat HTTPS.'));
    if (!navigator.geolocation) return reject(new Error('Browser ini tidak mendukung lokasi GPS.'));
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }),
      (error) => {
        if (error.code === error.PERMISSION_DENIED) reject(new Error('Izin lokasi ditolak. Izinkan akses lokasi untuk website ini, lalu coba lagi.'));
        else if (error.code === error.TIMEOUT) reject(new Error('Lokasi GPS tidak didapat (waktu habis). Pastikan GPS aktif lalu coba lagi.'));
        else reject(new Error('Lokasi GPS tidak tersedia. Aktifkan GPS/lokasi di perangkat Anda.'));
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

/** Ambang klien sedikit lebih ketat dari server agar foto yang dikirim pasti lolos pemeriksaan server. */
export const CLIENT_FACE_RULES = {
  frontalMaxYaw: 0.15,
  turnMinYaw: 0.4,
  minWidthRatio: 0.22,
  maxWidthRatio: 0.8,
  blinkClosed: 0.5,
  blinkOpen: 0.25,
};
