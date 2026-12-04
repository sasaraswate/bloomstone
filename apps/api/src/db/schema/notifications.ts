import { index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { id, tenantId } from './common.js';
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
