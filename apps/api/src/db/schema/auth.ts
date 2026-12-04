import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { id, tenantId, timestamps } from './common.js';
import { membershipRole, tenants, users } from './tenancy.js';

/*
 * Tables owned by the authentication library (Better Auth). Property names follow Better
 * Auth's field names so its Drizzle adapter can use them directly. Only the
 * `bloomstone_auth` database role can read or write them: they hold password hashes,
 * session tokens and reset tokens, which the request-serving app role never needs.
 */

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('auth_sessions_token_key').on(t.token),
    index('auth_sessions_user_idx').on(t.userId),
  ],
);

/** One row per sign-in method. For email/password, `password` holds the library's scrypt hash. */
export const authAccounts = pgTable(
  'auth_accounts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('auth_accounts_provider_account_key').on(t.providerId, t.accountId),
    index('auth_accounts_user_idx').on(t.userId),
  ],
);

/** Short-lived tokens (password reset, email verification). */
export const authVerifications = pgTable(
  'auth_verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('auth_verifications_identifier_idx').on(t.identifier)],
);

/**
 * Invitation to join a tenant. The raw token is shown once (link / email); only its
 * SHA-256 hash is stored. Owners are never created by invitation.
 */
export const tenantInvitations = pgTable(
  'tenant_invitations',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    role: membershipRole('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('tenant_invitations_token_hash_key').on(t.tokenHash),
    uniqueIndex('tenant_invitations_tenant_id_id_key').on(t.tenantId, t.id),
    // At most one open invitation per email per tenant.
    uniqueIndex('tenant_invitations_open_email_key')
      .on(t.tenantId, sql`lower(${t.email})`)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
    index('tenant_invitations_tenant_idx').on(t.tenantId, t.createdAt),
    check('tenant_invitations_role_not_owner', sql`${t.role} <> 'owner'`),
    check(
      'tenant_invitations_not_both',
      sql`not (${t.acceptedAt} is not null and ${t.revokedAt} is not null)`,
    ),
    check(
      'tenant_invitations_accepted_consistent',
      sql`(${t.acceptedAt} is null) = (${t.acceptedByUserId} is null)`,
    ),
  ],
);
