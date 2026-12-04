import { z } from 'zod';

/**
 * Server environment schema. The process refuses to start on invalid config
 * rather than running with surprising defaults. Secrets are read from the
 * environment only; never commit them to source control.
 */
const postgresUrl = z
  .string()
  .url()
  .refine((v) => v.startsWith('postgres://') || v.startsWith('postgresql://'), {
    message: 'must be a postgres:// or postgresql:// URL',
  });

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  // Default business time zone for the pilot. Every stored timestamp is UTC;
  // properties carry their own IANA zone once the property model exists.
  DEFAULT_TIME_ZONE: z
    .string()
    .default('Asia/Kolkata')
    .refine(isValidTimeZone, { message: 'must be a valid IANA time zone' }),
  // App-role connection (subject to row-level security). Required in production.
  DATABASE_URL: postgresUrl.optional(),
  // Owner-role connection for migrations and seeding only. Never used to serve requests.
  DATABASE_MIGRATION_URL: postgresUrl.optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  // Human-readable logs for local development only; production logs are JSON.
  LOG_PRETTY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Comma-separated browser origins allowed to call the API (CORS allow-list).
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((v) =>
      v
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(
        z
          .string()
          .url()
          .refine((v) => /^https?:\/\/[^/]+$/.test(v), {
            message: 'each origin must be http(s)://host[:port] with no path',
          }),
      ),
    ),
});

export const envSchema = baseEnvSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
    ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'is required in production' });
  }
});

export type Env = z.infer<typeof envSchema>;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}
