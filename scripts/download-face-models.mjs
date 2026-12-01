#!/usr/bin/env node
/**
 * Unduh model face recognition (sekali; idempoten). Dijalankan otomatis oleh `npm install` (postinstall)
 * dan bisa dijalankan manual: `npm run face:models`.
 *
 * Server (onnxruntime-node) → server/face/models/   (tidak pernah disajikan ke browser)
 *   - YuNet 2023mar   : deteksi wajah + 5 titik landmark  (OpenCV Zoo, MIT)
 *   - SFace 2021dec   : embedding wajah 128-d             (OpenCV Zoo, Apache-2.0)
 *   - MiniFASNet V2   : anti-spoofing pasif               (minivision-ai Silent-Face-Anti-Spoofing, Apache-2.0)
 * Browser (MediaPipe Tasks Vision) → public/vendor/mediapipe/
 *   - face_landmarker.task + berkas WASM (disalin dari node_modules/@mediapipe/tasks-vision/wasm)
 *
 * Checksum SHA-256 dipatok: berkas yang tidak cocok ditolak (mencegah model diganti di tengah jalan).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1')), '..');
const serverDir = path.join(root, 'server', 'face', 'models');
const publicDir = path.join(root, 'public', 'vendor', 'mediapipe');

const MODELS = [
  {
    file: path.join(serverDir, 'face_detection_yunet_2023mar.onnx'),
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx',
    sha256: process.env.FACE_MODEL_SKIP_CHECKSUM ? '' : '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  },
  {
    file: path.join(serverDir, 'face_recognition_sface_2021dec.onnx'),
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx',
    sha256: process.env.FACE_MODEL_SKIP_CHECKSUM ? '' : '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
  },
  {
    file: path.join(serverDir, 'minifasnet_v2.onnx'),
    url: 'https://huggingface.co/yakhyo/uniface-weights/resolve/main/minifasnet_v2.onnx',
    sha256: process.env.FACE_MODEL_SKIP_CHECKSUM ? '' : 'b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907',
  },
  {
    file: path.join(publicDir, 'face_landmarker.task'),
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    sha256: process.env.FACE_MODEL_SKIP_CHECKSUM ? '' : '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  },
];

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function download(model) {
  if (fs.existsSync(model.file)) {
    const existing = fs.readFileSync(model.file);
    if (!model.sha256 || sha256(existing) === model.sha256) return `ada    ${path.relative(root, model.file)}`;
  }
  const response = await fetch(model.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`${model.url} → HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const digest = sha256(buffer);
  if (model.sha256 && digest !== model.sha256) {
    throw new Error(`Checksum ${path.basename(model.file)} tidak cocok (${digest}). Set FACE_MODEL_SKIP_CHECKSUM=1 bila sengaja memperbarui model.`);
  }
  fs.mkdirSync(path.dirname(model.file), { recursive: true });
  fs.writeFileSync(model.file, buffer);
  return `unduh  ${path.relative(root, model.file)} (${(buffer.length / 1024).toFixed(0)} KB, sha256 ${digest})`;
}

function copyMediapipeWasm() {
  const source = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
  if (!fs.existsSync(source)) return 'lewati WASM MediaPipe (paket belum terpasang)';
  const target = path.join(publicDir, 'wasm');
  fs.mkdirSync(target, { recursive: true });
  for (const name of fs.readdirSync(source)) fs.copyFileSync(path.join(source, name), path.join(target, name));
  return `salin  ${path.relative(root, target)} (${fs.readdirSync(target).length} berkas)`;
}

try {
  for (const model of MODELS) console.log(`[face-models] ${await download(model)}`);
  console.log(`[face-models] ${copyMediapipeWasm()}`);
} catch (error) {
  // postinstall tidak boleh menggagalkan `npm install` (mis. CI tanpa internet); fitur wajah menolak dengan 503.
  console.warn(`[face-models] GAGAL: ${error instanceof Error ? error.message : error}`);
  console.warn('[face-models] Jalankan ulang `npm run face:models` setelah koneksi tersedia.');
  process.exitCode = process.env.npm_lifecycle_event === 'postinstall' ? 0 : 1;
}
