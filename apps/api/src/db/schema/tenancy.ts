import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  index,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { timestamps } from './common.js';

export const tenantStatus = pgEnum('tenant_status', ['trial', 'active', 'suspended', 'closed']);

/**
 * A customer of the SaaS (a property-management company). Bloomstone Stays is the first.
 * RLS: the app role can see/update only the tenant in its current context and can never
 * create or delete tenants (that is a platform operation via the owner role).
 */
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    status: tenantStatus('status').notNull().default('trial'),
    // Defaults for new properties; each property will carry its own zone and currency.
    defaultTimeZone: text('default_time_zone').notNull().default('Asia/Kolkata'),
    defaultCurrency: char('default_currency', { length: 3 }).notNull().default('INR'),
    countryCode: char('country_code', { length: 2 }).notNull().default('IN'),
    // Demo/sample workspaces are clearly flagged so they are never mistaken for real data.
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex('tenants_slug_key').on(t.slug)],
);

/**
 * A person who can sign in. Users are global (one person may work for several tenants);
 * access to a tenant comes only through a membership.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    // Better Auth's `name` field is mapped to this column (apps/api/src/auth/auth.ts).
    displayName: text('display_name').notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    ...timestamps,
  },
  (t) => [uniqueIndex('users_email_lower_key').on(sql`lower(${t.email})`)],
);

/** Roles from playbook Prompt 4. Permissions per role: apps/api/src/auth/permissions.ts. */
export const membershipRole = pgEnum('membership_role', [
  'owner',
  'admin',
  'manager',
  'operations',
  'read_only',
]);

export const tenantMemberships = pgTable(
  'tenant_memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    role: membershipRole('role').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('tenant_memberships_tenant_user_key').on(t.tenantId, t.userId),
    // Target for composite (tenant_id, id) foreign keys from child tables (ADR 0002).
    uniqueIndex('tenant_memberships_tenant_id_id_key').on(t.tenantId, t.id),
    index('tenant_memberships_user_idx').on(t.userId),
  ],
);
