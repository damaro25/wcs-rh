import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { seed } from '../../prisma/seed';
import { TEST_ENV, testDatabaseUrl } from './test-env';

export const SEED_FILE = join(__dirname, '.seed-result.json');

/** Recreates the test database from the migrations, then seeds a small deterministic dataset. */
export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  Object.assign(process.env, TEST_ENV, { DATABASE_URL: url });

  const prisma = new PrismaClient({ datasourceUrl: url });
  await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS app CASCADE');
  await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS audit CASCADE');
  await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS bi CASCADE');
  await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS public._prisma_migrations');
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    stdio: 'pipe',
    env: process.env,
    cwd: join(__dirname, '../..'),
  });

  const result = await seed(prisma, { employees: 150, randomSeed: 42 });
  await prisma.$disconnect();
  writeFileSync(SEED_FILE, JSON.stringify(result));
}
