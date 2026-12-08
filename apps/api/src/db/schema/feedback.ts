import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { id, tenantId } from './common.js';
import { tenants, users } from './tenancy.js';

/**
 * Customer feedback sent from inside the app (playbook Prompt 16, docs/launch/FEEDBACK.md).
 * Owners and admins see their workspace's feedback; the Bloomstone team reads all of it
 * through the platform role and moves it through new → reviewed → closed.
 */
export const feedback = pgTable(
  'feedback',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    rating: smallint('rating'),
    message: text('message').notNull(),
    // The page path only (no query string), so it never carries search terms or ids.
    page: text('page'),
    status: text('status').notNull().default('new'),
    teamNote: text('team_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('feedback_kind', sql`${t.kind} in ('idea', 'problem', 'praise', 'question')`),
    check('feedback_status', sql`${t.status} in ('new', 'reviewed', 'closed')`),
    check('feedback_rating', sql`${t.rating} is null or ${t.rating} between 1 and 5`),
    check('feedback_message_length', sql`char_length(${t.message}) between 1 and 2000`),
    check('feedback_page', sql`${t.page} is null or ${t.page} ~ '^/[A-Za-z0-9/_\\[\\]-]{0,199}$'`),
    index('feedback_tenant_idx').on(t.tenantId, t.createdAt),
    index('feedback_status_idx').on(t.status, t.createdAt),
  ],
);

/**
 * Product analytics (playbook Prompt 16, docs/launch/ANALYTICS.md). Written by the server
 * only, at the moment something happens. Deliberately holds no personal data: no user id,
 * no IP address, no names, emails or free text. The event name and property keys are an
 * allow-list in code (src/analytics/events.ts); values are numbers, booleans or short codes.
 */
export const productEvents = pgTable(
  'product_events',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    props: jsonb('props').$type<Record<string, string | number | boolean>>().notNull().default({}),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('product_events_name', sql`${t.name} ~ '^[a-z_]+\\.[a-z_]+$'`),
    check('product_events_props_small', sql`pg_column_size(${t.props}) < 1024`),
    index('product_events_tenant_idx').on(t.tenantId, t.occurredAt),
    index('product_events_name_idx').on(t.name, t.occurredAt),
  ],
);
