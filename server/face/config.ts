import net from 'node:net';
import type { SqlExecutor } from '../db/sql.ts';
import type { AttendanceConfig } from '../../src/shared/types.ts';

/** Pengaturan absensi: verifikasi wajah, radius GPS dari kantor, dan daftar IP kantor. */

export const DEFAULT_ATTENDANCE_CONFIG: AttendanceConfig = {
  faceRequired: false,
  gpsRequired: false,
  officeLatitude: null,
  officeLongitude: null,
  radiusMeters: 100,
  maxAccuracyMeters: 100,
  ipRequired: false,
  allowedIps: [],
};

export async function readAttendanceConfig(db: SqlExecutor): Promise<AttendanceConfig> {
  const { rows } = await db.query<{ payload: Partial<AttendanceConfig> }>("SELECT payload FROM hck_attendance_config WHERE id = 'default'");
  return { ...DEFAULT_ATTENDANCE_CONFIG, ...(rows[0]?.payload || {}) };
}

export async function writeAttendanceConfig(db: SqlExecutor, config: AttendanceConfig): Promise<void> {
  await db.query(
    `INSERT INTO hck_attendance_config (id, payload, updated_at) VALUES ('default', $1::jsonb, $2)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
    [JSON.stringify(config), config.updatedAt || new Date().toISOString()]
  );
}

/** "::ffff:10.0.0.5" → "10.0.0.5"; "[::1]" → "::1". */
export function normalizeIp(ip: string): string {
  const trimmed = ip.trim().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(trimmed);
  return mapped ? mapped[1] : trimmed;
}

/** Validasi satu entri IP kantor: alamat IPv4/IPv6 atau CIDR (mis. 103.10.20.0/24). Null bila tidak valid. */
export function parseIpRule(raw: string): { address: string; prefix?: number; family: 'ipv4' | 'ipv6' } | null {
  const [addressPart, prefixPart, extra] = raw.trim().split('/');
  if (extra !== undefined) return null;
  const address = normalizeIp(addressPart || '');
  const version = net.isIP(address);
  if (!version) return null;
  const family = version === 4 ? 'ipv4' : 'ipv6';
  if (prefixPart === undefined) return { address, family };
  if (!/^\d{1,3}$/.test(prefixPart)) return null;
  const prefix = Number(prefixPart);
  if (prefix < 0 || prefix > (version === 4 ? 32 : 128)) return null;
  return { address, prefix, family };
}

export function isIpAllowed(clientIp: string, rules: string[]): boolean {
  const list = new net.BlockList();
  for (const raw of rules) {
    const rule = parseIpRule(raw);
    if (!rule) continue;
    if (rule.prefix === undefined) list.addAddress(rule.address, rule.family);
    else list.addSubnet(rule.address, rule.prefix, rule.family);
  }
  const ip = normalizeIp(clientIp);
  const version = net.isIP(ip);
  if (!version) return false;
  return list.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}

/** Jarak dua koordinat (meter), rumus haversine. */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface ClientLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export function parseClientLocation(raw: unknown): ClientLocation | null {
  const value = (raw || {}) as Record<string, unknown>;
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  const accuracy = Number(value.accuracy);
  if (![latitude, longitude, accuracy].every(Number.isFinite)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || accuracy < 0) return null;
  return { latitude, longitude, accuracy };
}

/** Validasi input pengaturan dari Admin. Melempar Error berpesan Indonesia. */
export function validateAttendanceConfig(raw: Record<string, unknown>, current: AttendanceConfig): AttendanceConfig {
  const bool = (key: keyof AttendanceConfig) => (typeof raw[key] === 'boolean' ? (raw[key] as boolean) : (current[key] as boolean));
  const optionalCoordinate = (key: 'officeLatitude' | 'officeLongitude', limit: number) => {
    if (raw[key] === null || raw[key] === '') return null;
    if (raw[key] === undefined) return current[key];
    const value = Number(raw[key]);
    if (!Number.isFinite(value) || Math.abs(value) > limit) throw new Error(key === 'officeLatitude' ? 'Latitude kantor tidak valid.' : 'Longitude kantor tidak valid.');
    return Math.round(value * 1e7) / 1e7;
  };
  const integer = (key: 'radiusMeters' | 'maxAccuracyMeters', min: number, max: number, label: string) => {
    if (raw[key] === undefined) return current[key];
    const value = Number(raw[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label} harus ${min}–${max} meter.`);
    return value;
  };
  let allowedIps = current.allowedIps;
  if (raw.allowedIps !== undefined) {
    if (!Array.isArray(raw.allowedIps)) throw new Error('Daftar IP kantor tidak valid.');
    const entries = [...new Set(raw.allowedIps.map((entry) => String(entry).trim()).filter(Boolean))];
    if (entries.length > 50) throw new Error('Maksimal 50 IP kantor.');
    const invalid = entries.find((entry) => !parseIpRule(entry));
    if (invalid) throw new Error(`IP kantor tidak valid: ${invalid.slice(0, 60)}`);
    allowedIps = entries;
  }
  const next: AttendanceConfig = {
    faceRequired: bool('faceRequired'),
    gpsRequired: bool('gpsRequired'),
    officeLatitude: optionalCoordinate('officeLatitude', 90),
    officeLongitude: optionalCoordinate('officeLongitude', 180),
    radiusMeters: integer('radiusMeters', 20, 5000, 'Radius'),
    maxAccuracyMeters: integer('maxAccuracyMeters', 10, 1000, 'Batas akurasi GPS'),
    ipRequired: bool('ipRequired'),
    allowedIps,
  };
  if (next.gpsRequired && (next.officeLatitude === null || next.officeLongitude === null)) {
    throw new Error('Isi koordinat kantor sebelum mewajibkan lokasi GPS.');
  }
  if (next.ipRequired && next.allowedIps.length === 0) throw new Error('Tambahkan minimal satu IP kantor sebelum mewajibkan IP kantor.');
  return next;
}
