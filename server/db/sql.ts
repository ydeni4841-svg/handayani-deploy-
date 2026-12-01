import fs from 'node:fs';
import { Pool, type PoolConfig } from 'pg';

/**
 * Lapisan akses SQL yang sama untuk produksi (Neon / PostgreSQL via `pg`) dan
 * dev/test (PGlite: PostgreSQL asli dalam WASM, berjalan di dalam proses Node).
 * Semua repository hanya bergantung pada interface ini.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SqlRow = Record<string, any>;

export interface SqlExecutor {
  /** Satu statement dengan parameter $1..$n. */
  query<R extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

export interface SqlDatabase extends SqlExecutor {
  readonly driver: 'neon-postgresql' | 'pglite';
  /** Beberapa statement tanpa parameter (mis. skema/migrasi). */
  exec(sql: string): Promise<void>;
  /** Menjalankan fn dalam satu transaksi; rollback otomatis bila fn melempar error. */
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createPgDatabase(poolConfig: PoolConfig): SqlDatabase {
  const pool = new Pool(poolConfig);
  return {
    driver: 'neon-postgresql',
    query: async (sql, params) => {
      const result = await pool.query(sql, params as unknown[] | undefined);
      return { rows: result.rows };
    },
    exec: async (sql) => {
      await pool.query(sql);
    },
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({
          query: async (sql, params) => ({ rows: (await client.query(sql, params as unknown[] | undefined)).rows }),
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/**
 * PGlite in-process. `dataDir` = folder persisten (mis. data/pgdata); kosong = database di memori (test).
 * PGlite memakai satu koneksi; transaksi diserialkan oleh PGlite sendiri.
 */
export async function createPgliteDatabase(dataDir?: string): Promise<SqlDatabase> {
  const { PGlite } = await import('@electric-sql/pglite');
  // PGlite hanya membuat folder terakhir; instalasi baru (tanpa folder data/) gagal ENOENT tanpa ini.
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  await pg.waitReady;
  return {
    driver: 'pglite',
    query: async (sql, params) => {
      const result = await pg.query(sql, params as unknown[] | undefined);
      return { rows: result.rows as never[] };
    },
    exec: async (sql) => {
      await pg.exec(sql);
    },
    transaction: (fn) =>
      pg.transaction((tx) =>
        fn({
          query: async (sql, params) => ({ rows: (await tx.query(sql, params as unknown[] | undefined)).rows as never[] }),
        })
      ),
    close: () => pg.close(),
  };
}

export type DatabaseDriverName = 'neon-postgresql' | 'pglite';

/**
 * Memilih database sesuai konfigurasi:
 * - DATABASE_URL terisi → PostgreSQL/Neon (produksi; aman multi-instance)
 * - selain itu           → PGlite persisten di `pgliteDir` (dev lokal; satu proses)
 */
export async function openConfiguredDatabase(options: {
  databaseUrl?: string;
  poolConfig?: () => PoolConfig;
  pgliteDir: string;
}): Promise<SqlDatabase> {
  if (options.databaseUrl && options.poolConfig) return createPgDatabase(options.poolConfig());
  return createPgliteDatabase(options.pgliteDir);
}
