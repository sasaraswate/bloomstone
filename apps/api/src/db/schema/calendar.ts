import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { channelAccounts, syncJobs } from './channels.js';
import { id, tenantId, timestamps } from './common.js';
import { units } from './properties.js';

export const feedDirection = pgEnum('calendar_feed_direction', ['import', 'export']);
export const feedStatus = pgEnum('calendar_feed_status', ['active', 'paused', 'error', 'revoked']);

/**
 * iCal feeds, per unit. Calendar-only (ADR 0005): blocked dates, never rates or guests.
 * - import: `url` holds the OTA's export URL **encrypted** (SecretBox, bound to the tenant);
 *   it usually embeds a secret token. `url_host` is the plain host name for display and
 *   `url_fingerprint` (SHA-256 of the normalised URL) stops the same feed being added twice.
 * - export: only a SHA-256 hash of our feed token is stored; the token is shown once.
 * - source_key: the channel the calendar belongs to (airbnb, booking_com, ...). For an export
 *   feed it names the site that will read it, so blocks imported from that site are not
 *   echoed back to it.
 */
export const calendarFeeds = pgTable(
  'calendar_feeds',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    channelAccountId: uuid('channel_account_id'),
    direction: feedDirection('direction').notNull(),
    label: text('label').notNull(),
    url: text('url'),
    urlHost: text('url_host'),
    urlFingerprint: text('url_fingerprint'),
    sourceKey: text('source_key'),
    exportTokenHash: text('export_token_hash'),
    etag: text('etag'),
    lastModified: text('last_modified'),
    lastHttpStatus: integer('last_http_status'),
    status: feedStatus('status').notNull().default('active'),
    pollIntervalMinutes: integer('poll_interval_minutes').notNull().default(30),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastError: text('last_error'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'calendar_feeds_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'calendar_feeds_account_fk',
      columns: [t.tenantId, t.channelAccountId],
      foreignColumns: [channelAccounts.tenantId, channelAccounts.id],
    }).onDelete('restrict'),
    unique('calendar_feeds_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('calendar_feeds_export_token_key')
      .on(t.exportTokenHash)
      .where(sql`${t.exportTokenHash} is not null`),
    index('calendar_feeds_due_idx').on(t.status, t.nextRunAt),
    uniqueIndex('calendar_feeds_unit_url_key')
      .on(t.tenantId, t.unitId, t.urlFingerprint)
      .where(sql`${t.urlFingerprint} is not null and ${t.status} <> 'revoked'`),
    index('calendar_feeds_unit_idx').on(t.tenantId, t.unitId),
    check(
      'calendar_feeds_direction_fields',
      sql`(${t.direction} = 'import' and ${t.url} is not null and ${t.exportTokenHash} is null)
       or (${t.direction} = 'export' and ${t.url} is null and ${t.exportTokenHash} is not null)`,
    ),
    check('calendar_feeds_poll_interval', sql`${t.pollIntervalMinutes} between 5 and 1440`),
  ],
);

export const syncRunStatus = pgEnum('sync_run_status', ['running', 'succeeded', 'failed']);

/** Sync history: one row per import run, with counts of what changed. */
export const calendarSyncRuns = pgTable(
  'calendar_sync_runs',
  {
    id: id(),
    tenantId: tenantId(),
    calendarFeedId: uuid('calendar_feed_id').notNull(),
    syncJobId: uuid('sync_job_id'),
    status: syncRunStatus('status').notNull().default('running'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    httpStatus: integer('http_status'),
    eventsSeen: integer('events_seen').notNull().default(0),
    blocksCreated: integer('blocks_created').notNull().default(0),
    blocksUpdated: integer('blocks_updated').notNull().default(0),
    blocksRemoved: integer('blocks_removed').notNull().default(0),
    error: text('error'),
    trigger: text('trigger').notNull().default('scheduled'),
    eventsSkipped: integer('events_skipped').notNull().default(0),
    notModified: boolean('not_modified').notNull().default(false),
    /** What changed: [{action, uid, startDate, endDate}], capped at 200 entries. */
    changes: jsonb('changes'),
  },
  (t) => [
    foreignKey({
      name: 'calendar_sync_runs_feed_fk',
      columns: [t.tenantId, t.calendarFeedId],
      foreignColumns: [calendarFeeds.tenantId, calendarFeeds.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'calendar_sync_runs_job_fk',
      columns: [t.tenantId, t.syncJobId],
      foreignColumns: [syncJobs.tenantId, syncJobs.id],
    }).onDelete('restrict'),
    index('calendar_sync_runs_feed_idx').on(t.tenantId, t.calendarFeedId, t.startedAt),
  ],
);
