import { dbStore } from './store.ts';
import { insertNotifications } from './repositories/crm.ts';
import { sendSecurityAlertEmail } from './email.ts';
import { consumePublicRateLimit, incrementWindowCounter } from './security.ts';
import { markDataChanged } from './realtime.ts';

/**
 * Notifikasi keamanan otomatis untuk Admin (audit SEC-014): notifikasi in-app + email.
 * Dipanggil SETELAH operasi database selesai (bukan di dalam withSql lain). Kegagalan kirim tidak pernah
 * menggagalkan request pengguna; hanya dicatat di log server.
 */

export type SecurityAlertKind =
  | 'ACCOUNT_LOCKED'
  | 'FAILED_LOGIN_SURGE'
  | 'ADMIN_NEW_DEVICE'
  | 'FULL_BACKUP_DOWNLOADED'
  | 'PERMISSIONS_CHANGED'
  | 'ADMIN_DEACTIVATED';

export interface SecurityAlert {
  kind: SecurityAlertKind;
  title: string;
  message: string;
  /** Baris detail untuk email. */
  details?: string[];
  /** Hanya pengguna ini (mis. Admin yang login dari perangkat baru). Default: semua Admin aktif. */
  onlyUserIds?: string[];
  /** Admin yang tidak perlu diberi tahu (pelaku tindakan itu sendiri). */
  excludeUserId?: string;
  /** Kunci peredam: alert dengan kunci sama paling banyak sekali per `throttleMs`. */
  throttleKey?: string;
  throttleMs?: number;
}

/** Jumlah login gagal se-sistem dalam 15 menit yang dianggap lonjakan (indikasi serangan tebak password). */
export const FAILED_LOGIN_SURGE_THRESHOLD = 20;
const SURGE_WINDOW_MS = 15 * 60_000;

let lastAlertPromise: Promise<void> = Promise.resolve();
/** Test: tunggu alert terakhir selesai diproses. */
export function waitForPendingSecurityAlerts(): Promise<void> {
  return lastAlertPromise;
}

async function deliver(alert: SecurityAlert): Promise<void> {
  if (alert.throttleKey) {
    const gate = await consumePublicRateLimit(`security-alert:${alert.throttleKey}`, 1, alert.throttleMs ?? 15 * 60_000);
    if (!gate.allowed) return;
  }
  const recipients = await dbStore.withSql(async ({ db }) => {
    const { rows } = await db.query<{ id: string; email: string }>(
      alert.onlyUserIds
        ? "SELECT id, email FROM hck_users WHERE id = ANY($1::text[]) AND is_active"
        : "SELECT id, email FROM hck_users WHERE role = 'ADMIN' AND is_active",
      alert.onlyUserIds ? [alert.onlyUserIds] : []
    );
    return rows.filter((row) => row.id !== alert.excludeUserId);
  });
  if (recipients.length === 0) return;
  const now = new Date().toISOString();
  await dbStore.withSql(({ db }) => insertNotifications(db, recipients.map((recipient) => ({
    userId: recipient.id,
    title: alert.title,
    message: alert.message,
    category: 'KEAMANAN' as const,
    link: '/admin/dashboard',
    createdAt: now,
  }))));
  markDataChanged();
  await Promise.all(recipients.map((recipient) =>
    sendSecurityAlertEmail(recipient.email, alert.title, [alert.message, ...(alert.details ?? [])]).catch((error) => {
      console.error('[SecurityAlertEmailError]', error instanceof Error ? error.message : error);
    })
  ));
}

/** Kirim alert di latar belakang (tidak menahan respons). */
export function raiseSecurityAlert(alert: SecurityAlert): void {
  const run = deliver(alert).catch((error) => {
    console.error('[SecurityAlertError]', alert.kind, error instanceof Error ? error.message : error);
  });
  lastAlertPromise = lastAlertPromise.then(() => run);
}

/** Hitung login gagal se-sistem; tepat saat mencapai ambang, kirim satu alert lonjakan. */
export async function trackFailedLoginForSurge(ip: string): Promise<void> {
  try {
    const count = await incrementWindowCounter('global-login-failures', SURGE_WINDOW_MS);
    if (count === FAILED_LOGIN_SURGE_THRESHOLD) {
      raiseSecurityAlert({
        kind: 'FAILED_LOGIN_SURGE',
        title: 'Lonjakan login gagal',
        message: `${FAILED_LOGIN_SURGE_THRESHOLD} percobaan login gagal dalam 15 menit terakhir di seluruh sistem. Kemungkinan ada upaya menebak password.`,
        details: [`IP terakhir: ${ip}`, `Waktu: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`],
        throttleKey: 'failed-login-surge',
        throttleMs: SURGE_WINDOW_MS,
      });
    }
  } catch (error) {
    console.error('[SecurityAlertError] surge counter', error instanceof Error ? error.message : error);
  }
}
