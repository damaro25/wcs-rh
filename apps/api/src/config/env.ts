import { z } from 'zod';

/** Every setting comes from the environment and is validated at startup: the API refuses to start on a bad value. */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  /** Comma-separated list of "<version>:<base64 32-byte key>". The first entry encrypts, all entries decrypt. */
  DATA_ENCRYPTION_KEYS: z.string().min(1),
  /** Base64 key (32 bytes) for HMAC lookups on encrypted fields. */
  DATA_HMAC_KEY: z.string().min(1),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  /** Gotenberg service that turns Word documents into PDF. Empty: only Word documents are produced. */
  GOTENBERG_URL: z
    .string()
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  PDF_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  /** Employer name printed in contracts ({{company.name}}). [À CONFIRMER] exact legal name. */
  COMPANY_LEGAL_NAME: z.string().min(1).default('Winning Consortium Simandou'),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
