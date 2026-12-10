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
  // Platform-role connection: super-admin screens, plans, subscriptions and payment
  // webhooks only (docs/BILLING.md). Without it, billing and super-admin answer 503.
  PLATFORM_DATABASE_URL: postgresUrl.optional(),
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
  // How system emails (password reset; workspace emails when a workspace has no SMTP of
  // its own) are delivered.
  //   smtp = sent through the SMTP server below (Gmail, Google Workspace, any provider)
  //   log  = written to the API log (development/test only; the log contains the link)
  //   none = not sent (invitations still work through the copy-link button)
  EMAIL_TRANSPORT: z.enum(['smtp', 'log', 'none']).optional(),
  // System SMTP server, used when EMAIL_TRANSPORT=smtp. For Gmail: smtp.gmail.com, port
  // 465, SMTP_SECURITY=tls, SMTP_USER = the Gmail address, SMTP_PASSWORD = a Google App
  // Password (not the normal password). See docs/EMAIL.md.
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  // tls = encrypted from the start (port 465); starttls = upgrade required (port 587);
  // none = unencrypted (local test servers only; refused in production).
  SMTP_SECURITY: z.enum(['tls', 'starttls', 'none']).default('starttls'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  // Sender, e.g. "Bloomstone <no-reply@example.com>". Gmail only sends as the account
  // itself or an alias verified in Gmail settings.
  EMAIL_FROM: z.string().trim().min(3).optional(),
  // Key that encrypts secrets stored in the database (workspace SMTP passwords). At least
  // 32 random characters (`openssl rand -base64 48`). Required in production. Changing it
  // makes stored SMTP passwords unreadable; workspaces must re-enter them.
  SECRETS_ENCRYPTION_KEY: z.string().min(32, 'must be at least 32 characters').optional(),
  // Number of reverse proxies in front of the API (Next.js proxy, Caddy, load balancer).
  // Used to find the client IP for rate limiting. Never set higher than the real number:
  // clients could then spoof their IP with X-Forwarded-For.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  // Who may create an account. open = anyone (the default); invite_only = only someone with
  // a pending invitation for that email address, so a server used by one business is not
  // open to strangers. Set it after the first owner account exists (docs/DEPLOYMENT.md).
  SIGNUP_MODE: z.enum(['open', 'invite_only']).default('open'),
  // Free-trial length for newly created workspaces.
  TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(30),
  // Days a workspace keeps full access after a renewal payment fails (docs/BILLING.md).
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(30).default(7),
  // Background sweep that expires ended trials and grace periods (off in tests).
  BILLING_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Razorpay, TEST MODE ONLY (docs/BILLING.md). Live keys are refused: taking real payments
  // needs a separate, approved change. The secrets come from the Razorpay dashboard (Test
  // mode) and live only in the environment, never in the database or source control.
  RAZORPAY_KEY_ID: z
    .string()
    .trim()
    .regex(
      /^rzp_test_[A-Za-z0-9]+$/,
      'must be a Razorpay TEST key (rzp_test_…); live keys are refused',
    )
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().trim().min(8).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(8).optional(),
  // Razorpay API base URL. Only for pointing tests at a local stub; refused in production.
  RAZORPAY_API_URL: z.string().url().default('https://api.razorpay.com/v1'),
  // Rate limiting (auth endpoints and API). Only disable for local debugging.
  RATE_LIMIT_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // First-party product analytics (docs/launch/ANALYTICS.md): allow-listed events with no
  // personal data, stored in this database. Set to false to record nothing.
  PRODUCT_ANALYTICS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // iCal import: background sync of connected calendars (off in tests; manual sync still works).
  ICAL_SYNC_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Lets iCal feeds point at localhost/private addresses. Local development and tests only;
  // refused in production (it would let a workspace reach the server's internal network).
  ICAL_ALLOW_PRIVATE_NETWORK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Channel connectors: background worker for the sync queue (off in tests; tests run it
  // directly). The mock connector is for development and tests and refused in production.
  CHANNEL_SYNC_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  CHANNEL_MOCK_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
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
    if (env.EMAIL_TRANSPORT !== 'smtp') return;
    for (const key of ['SMTP_HOST', 'EMAIL_FROM'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'is required when EMAIL_TRANSPORT=smtp',
        });
      }
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_PASSWORD'],
        message: 'SMTP_USER and SMTP_PASSWORD must be set together',
      });
    }
  })
  .superRefine((env, ctx) => {
    const keys = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'] as const;
    const set = keys.filter((k) => env[k]);
    if (set.length && set.length !== keys.length) {
      for (const k of keys.filter((k) => !env[k])) {
        ctx.addIssue({
          code: 'custom',
          path: [k],
          message:
            'Razorpay needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET together',
        });
      }
    }
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    if (!env.SECRETS_ENCRYPTION_KEY || PLACEHOLDER_SECRET.test(env.SECRETS_ENCRYPTION_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_ENCRYPTION_KEY'],
        message: 'is required in production and must not be a placeholder',
      });
    }
    if (env.EMAIL_TRANSPORT === 'smtp' && env.SMTP_SECURITY === 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_SECURITY'],
        message: 'unencrypted SMTP is not allowed in production',
      });
    }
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
    if (env.RAZORPAY_API_URL !== 'https://api.razorpay.com/v1') {
      ctx.addIssue({
        code: 'custom',
        path: ['RAZORPAY_API_URL'],
        message: 'must not be changed in production',
      });
    }
    if (env.ICAL_ALLOW_PRIVATE_NETWORK) {
      ctx.addIssue({
        code: 'custom',
        path: ['ICAL_ALLOW_PRIVATE_NETWORK'],
        message: 'must not be enabled in production',
      });
    }
    if (env.CHANNEL_MOCK_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHANNEL_MOCK_ENABLED'],
        message: 'the mock connector must not be enabled in production',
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
    // Mock connector: on by default in development and tests, never in production.
    CHANNEL_MOCK_ENABLED: env.CHANNEL_MOCK_ENABLED ?? env.NODE_ENV !== 'production',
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
