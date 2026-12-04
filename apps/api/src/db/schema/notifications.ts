import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { id, tenantId, timestamps } from './common.js';
import { tenants, users } from './tenancy.js';

export const notificationChannel = pgEnum('notification_channel', ['in_app', 'email']);
export const notificationStatus = pgEnum('notification_status', [
  'pending',
  'sent',
  'failed',
  'read',
]);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    channel: notificationChannel('channel').notNull().default('in_app'),
    status: notificationStatus('status').notNull().default('pending'),
    // Same event processed twice must not notify twice.
    dedupeKey: text('dedupe_key'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('notifications_dedupe_key')
      .on(t.tenantId, t.userId, t.channel, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    index('notifications_user_idx').on(t.tenantId, t.userId, t.status, t.createdAt),
  ],
);

/**
 * Outgoing email (SMTP) settings of a workspace, e.g. its own Gmail or Google Workspace
 * account. One row per tenant. The password is stored encrypted (AES-256-GCM, key from
 * SECRETS_ENCRYPTION_KEY) and is never returned by the API.
 */
export const tenantEmailSettings = pgTable(
  'tenant_email_settings',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    enabled: boolean('enabled').notNull().default(false),
    provider: text('provider').notNull().default('custom'),
    host: text('host').notNull(),
    port: integer('port').notNull(),
    security: text('security').notNull(),
    username: text('username'),
    passwordEncrypted: text('password_encrypted'),
    fromEmail: text('from_email').notNull(),
    fromName: text('from_name'),
    replyTo: text('reply_to'),
    lastTestAt: timestamp('last_test_at', { withTimezone: true }),
    lastTestOk: boolean('last_test_ok'),
    lastTestError: text('last_test_error'),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps,
  },
  (t) => [
    check('tenant_email_settings_port', sql`${t.port} between 1 and 65535`),
    check('tenant_email_settings_security', sql`${t.security} in ('tls', 'starttls', 'none')`),
  ],
);
