import { createHash } from 'node:crypto';

/** Deterministic test-only keys: the seed (global setup) and the test workers must share them. */
const testKey = (label: string): string =>
  createHash('sha256').update(`wcs-rh-test-${label}`).digest('base64');

/**
 * Integration tests need a dedicated database: TEST_DATABASE_URL (or DATABASE_URL in CI).
 * Its name must end with "_test": the global setup drops and recreates every schema in it.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set TEST_DATABASE_URL to a disposable database ending with "_test"');
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run integration tests on "${name}": the database name must end with "_test"`,
    );
  }
  return url;
}

export const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: testKey('jwt') + testKey('jwt-2'),
  DATA_ENCRYPTION_KEYS: `1:${testKey('enc')}`,
  DATA_HMAC_KEY: testKey('hmac'),
  COOKIE_SECURE: 'false',
  LOG_LEVEL: 'error',
  RATE_LIMIT_PER_MINUTE: '100000',
  LOGIN_RATE_LIMIT_PER_MINUTE: '100000',
};
