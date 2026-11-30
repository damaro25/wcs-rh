// Creates apps/api/.env from .env.example with freshly generated secrets (local development only).
// Leaves an existing .env untouched. Shared by scripts/dev.sh and scripts/dev.ps1.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'api');
const target = join(apiDir, '.env');
if (existsSync(target)) {
  console.log('apps/api/.env existe déjà : conservé.');
  process.exit(0);
}
const env = readFileSync(join(apiDir, '.env.example'), 'utf8')
  .replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${randomBytes(48).toString('base64')}`)
  .replace(
    /^DATA_ENCRYPTION_KEYS=.*$/m,
    `DATA_ENCRYPTION_KEYS=1:${randomBytes(32).toString('base64')}`,
  )
  .replace(/^DATA_HMAC_KEY=.*$/m, `DATA_HMAC_KEY=${randomBytes(32).toString('base64')}`);
writeFileSync(target, env, { mode: 0o600 });
console.log('apps/api/.env créé avec des secrets générés.');
