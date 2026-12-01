import { dbStore } from './store.ts';
import type { SecurityRecordValue, SecurityStorage } from './security.ts';

/**
 * Penyimpanan state keamanan di PostgreSQL (tabel hck_security_records, id = `${kind}:${key}` — sama
 * dengan format lama sehingga catatan yang sudah tersimpan tetap berlaku).
 *
 * Setiap update berjalan dalam transaksi dengan advisory lock per id: dua request di instance berbeda
 * untuk kunci yang sama (mis. dua percobaan kode reset) diproses berurutan, tidak saling menimpa.
 */

const CLEANUP_EVERY_N_UPDATES = 500;
let updatesSinceCleanup = 0;

const recordId = (kind: string, key: string) => `${kind}:${key}`;

export function createSqlSecurityStorage(): SecurityStorage {
  return {
    async read(kind, key, now) {
      return dbStore.withSql(async ({ db }) => {
        const { rows } = await db.query<{ data: Record<string, unknown>; expires_at: string | Date }>(
          'SELECT data, expires_at FROM hck_security_records WHERE id = $1 AND expires_at > to_timestamp($2 / 1000.0)',
          [recordId(kind, key), now]
        );
        return rows[0] ? { data: rows[0].data, expiresAt: new Date(rows[0].expires_at).getTime() } : null;
      });
    },

    async update(kind, key, now, fn) {
      const id = recordId(kind, key);
      const outcome = await dbStore.withSql((ctx) => ctx.transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [id]);
        const { rows } = await tx.query<{ data: Record<string, unknown>; expires_at: string | Date }>(
          'SELECT data, expires_at FROM hck_security_records WHERE id = $1',
          [id]
        );
        const stored = rows[0] ? { data: rows[0].data, expiresAt: new Date(rows[0].expires_at).getTime() } : null;
        const current: SecurityRecordValue | null = stored && stored.expiresAt > now ? stored : null;
        const { next, result } = fn(current);
        if (next === null || (next === undefined && stored && !current)) {
          // Dihapus, atau catatan kedaluwarsa yang tidak diperbarui → bersihkan.
          await tx.query('DELETE FROM hck_security_records WHERE id = $1', [id]);
        } else if (next) {
          await tx.query(
            `INSERT INTO hck_security_records (id, kind, data, expires_at) VALUES ($1, $2, $3::jsonb, to_timestamp($4 / 1000.0))
             ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
            [id, kind, JSON.stringify(next.data), next.expiresAt]
          );
        }
        return result;
      }));

      updatesSinceCleanup += 1;
      if (updatesSinceCleanup >= CLEANUP_EVERY_N_UPDATES) {
        updatesSinceCleanup = 0;
        void dbStore.withSql(({ db }) => db.query('DELETE FROM hck_security_records WHERE expires_at <= NOW()')).catch(() => {});
      }
      return { result: outcome, persisted: true };
    },
  };
}
