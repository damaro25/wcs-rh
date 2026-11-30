import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { TEST_ENV, testDatabaseUrl } from './test/integration/test-env';

/** Integration tests run against a real PostgreSQL database (DATABASE_URL), reset before the run. */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/integration/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/integration/global-setup.ts'],
    fileParallelism: false,
    env: { ...TEST_ENV, DATABASE_URL: testDatabaseUrl() },
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
