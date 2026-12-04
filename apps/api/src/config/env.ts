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
  // Auth-role connection used only by the authentication library (users, auth_* tables).
  AUTH_DATABASE_URL: postgresUrl.optional(),
  // Signs session cookies and tokens. At least 32 random characters; generate with
  // `openssl rand -base64 48`. Rotating it signs everyone out.
  AUTH_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
  // Public URL of the web app as users see it (links in emails, auth redirects). The web app
  // proxies /api/* to this API, so browser cookies are first-party.
  APP_PUBLIC_URL: z
    .string()
    .url()
    .default('http://localhost:3000')
    .refine((v) => /^https?:\/\/[^/]+$/.test(v), {
      message: 'must be http(s)://host[:port] with no path',
    }),
  // How outgoing auth emails (password reset, invitations) are delivered.
  //   log  = written to the API log (development/test only; the log contains the link)
  //   none = not sent (production until an email provider is configured; invitations
  //          still work through the copy-link button)
  EMAIL_TRANSPORT: z.enum(['log', 'none']).optional(),
  // Number of reverse proxies in front of the API (Next.js proxy, Caddy, load balancer).
  // Used to find the client IP for rate limiting. Never set higher than the real number:
  // clients could then spoof their IP with X-Forwarded-For.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  // Free-trial length for newly created workspaces (provisional until billing, Prompt 13).
  TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(30),
  // Rate limiting (auth endpoints and API). Only disable for local debugging.
  RATE_LIMIT_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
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

const PLACEHOLDER_SECRET = /^(dev-only|change-?me|test-only)/i;

export const envSchema = baseEnvSchema
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['DATABASE_URL', 'AUTH_DATABASE_URL', 'AUTH_SECRET'] as const) {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: 'is required in production' });
    }
    if (env.AUTH_SECRET && PLACEHOLDER_SECRET.test(env.AUTH_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_SECRET'],
        message: 'must not be a placeholder in production',
      });
    }
    if (env.EMAIL_TRANSPORT === 'log') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_TRANSPORT'],
        message: '"log" writes secret links to logs and is not allowed in production',
      });
    }
    if (!env.APP_PUBLIC_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_PUBLIC_URL'],
        message: 'must use https in production',
      });
    }
  })
  .transform((env) => ({
    ...env,
    EMAIL_TRANSPORT: env.EMAIL_TRANSPORT ?? (env.NODE_ENV === 'production' ? 'none' : 'log'),
  }));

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
