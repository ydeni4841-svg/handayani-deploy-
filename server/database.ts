export interface NeonDatabaseConfig {
  provider: 'neon-postgresql' | 'local-pglite';
  configured: boolean;
  isNeonHost: boolean;
  sslRequired: boolean;
  host: string | null;
  databaseName: string | null;
  maskedUrl: string | null;
}

export function parseNeonDatabaseUrl(rawUrl?: string): NeonDatabaseConfig {
  const value = (rawUrl || '').trim();
  if (!value) {
    return {
      provider: 'local-pglite',
      configured: false,
      isNeonHost: false,
      sslRequired: false,
      host: null,
      databaseName: null,
      maskedUrl: null,
    };
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
      throw new Error('DATABASE_URL harus menggunakan protokol postgresql:// atau postgres://');
    }
    const host = parsed.hostname;
    const isNeonHost = host.includes('neon.tech');
    const sslMode = parsed.searchParams.get('sslmode');
    const sslRequired = sslMode === 'require' || sslMode === 'verify-full' || isNeonHost;
    const databaseName = parsed.pathname.replace(/^\//, '') || 'neondb';
    const maskedUser = parsed.username ? `${parsed.username}:***` : '***';
    const maskedUrl = `${parsed.protocol}//${maskedUser}@${parsed.host}/${databaseName}${parsed.search}`;

    return {
      provider: 'neon-postgresql',
      configured: true,
      isNeonHost,
      sslRequired,
      host,
      databaseName,
      maskedUrl,
    };
  } catch (err) {
    throw new Error(
      err instanceof Error ? err.message : 'Format DATABASE_URL PostgreSQL Neon tidak valid.'
    );
  }
}

export function getDatabaseConfig(): NeonDatabaseConfig {
  return parseNeonDatabaseUrl(process.env.DATABASE_URL);
}
