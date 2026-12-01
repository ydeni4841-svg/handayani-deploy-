import { dbStore } from '../store.ts';
import type { SqlExecutor } from '../db/sql.ts';

/** Jalankan `work` dalam satu transaksi SQL (semua tulis langsung ke PostgreSQL, tanpa cache). */
export function runSqlWrite<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
  return dbStore.withSql((ctx) => ctx.transaction(work));
}

/** Baca saja (tanpa transaksi). */
export function runSqlRead<T>(work: (db: SqlExecutor) => Promise<T>): Promise<T> {
  return dbStore.withSql(({ db }) => work(db));
}

/** Serialisasi penulisan sejenis lintas instance (mis. slug/kode unik) dengan advisory lock transaksi. */
export async function lockKey(tx: SqlExecutor, key: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
}
