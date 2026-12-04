import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Env } from '../config/env.js';
import type { Database } from '../db/client.js';
import { authAccounts, authSessions, authVerifications, users } from '../db/schema/index.js';
import type { Mailer } from './mailer.js';

export const AUTH_BASE_PATH = '/api/v1/auth';
/** Header the API sets from Express' proxy-aware `req.ip`; any client-sent value is replaced. */
export const CLIENT_IP_HEADER = 'x-bloomstone-client-ip';
export const SESSION_DAYS = 7;

/**
 * Better Auth (ADR 0006): email + password, database sessions in our own PostgreSQL,
 * scrypt password hashing done by the library. Uses the dedicated auth database role.
 */
export function createAuth(
  env: Env,
  db: Database,
  mailer: Mailer,
  onMailError?: (e: unknown) => void,
) {
  return betterAuth({
    appName: 'Bloomstone',
    baseURL: env.APP_PUBLIC_URL,
    basePath: AUTH_BASE_PATH,
    secret: env.AUTH_SECRET,
    trustedOrigins: [...new Set([env.APP_PUBLIC_URL, ...env.WEB_ORIGINS])],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
      },
    }),
    user: { fields: { name: 'displayName' } },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: true,
      // Not enforced: production may run without an email server (see docs/EMAIL.md).
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        try {
          await mailer.send({
            to: user.email,
            subject: 'Reset your Bloomstone password',
            text: `Someone asked to reset the password for this account.\n\nReset it here (valid for 1 hour): ${url}\n\nIf this was not you, ignore this email.`,
          });
        } catch (e) {
          // Answer the same either way (no account enumeration); the failure is logged.
          onMailError?.(e);
        }
      },
    },
    session: {
      expiresIn: SESSION_DAYS * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
    },
    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED,
      storage: 'memory',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60 * 60, max: 10 },
        '/request-password-reset': { window: 60 * 60, max: 5 },
        '/reset-password': { window: 60 * 60, max: 10 },
        '/change-password': { window: 60 * 60, max: 10 },
      },
    },
    advanced: {
      cookiePrefix: 'bloomstone',
      useSecureCookies: env.APP_PUBLIC_URL.startsWith('https://'),
      database: { generateId: 'uuid' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;
