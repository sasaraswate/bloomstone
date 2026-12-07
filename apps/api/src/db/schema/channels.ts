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
import { id, tenantId, timestamps } from './common.js';
import { ratePlans, units } from './properties.js';
import { tenants } from './tenancy.js';

export const channelKind = pgEnum('channel_kind', ['direct', 'manual', 'ical', 'ota_api', 'mock']);
export const channelIntegrationStatus = pgEnum('channel_integration_status', [
  'available',
  'calendar_only',
  'dev_only',
  'awaiting_partner_approval',
]);

/**
 * Global channel registry (not tenant-owned). `capabilities` mirrors the adapter's declared
 * flags (ADR 0005); OTA entries stay 'awaiting_partner_approval' until a provider approves us.
 */
export const channels = pgTable('channels', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  kind: channelKind('kind').notNull(),
  integrationStatus: channelIntegrationStatus('integration_status').notNull(),
  capabilities: jsonb('capabilities').notNull().default({}),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps,
});

export const channelAccountStatus = pgEnum('channel_account_status', [
  'not_connected',
  'connected',
  'error',
  'disabled',
]);

export const channelAccounts = pgTable(
  'channel_accounts',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    channelKey: text('channel_key')
      .notNull()
      .references(() => channels.key, { onDelete: 'restrict' }),
    displayName: text('display_name').notNull(),
    status: channelAccountStatus('status').notNull().default('not_connected'),
    externalAccountId: text('external_account_id'),
    // Reference to a secret in the server-side secret store. NEVER the secret itself,
    // and never an OTA password (ADR 0005).
    credentialRef: text('credential_ref'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    lastError: text('last_error'),
    ...timestamps,
  },
  (t) => [
    unique('channel_accounts_tenant_id_id_key').on(t.tenantId, t.id),
    // Lets booking channel refs prove the account belongs to the channel they name.
    unique('channel_accounts_tenant_id_channel_key').on(t.tenantId, t.id, t.channelKey),
    index('channel_accounts_tenant_channel_idx').on(t.tenantId, t.channelKey),
  ],
);

export const channelCredentialKind = pgEnum('channel_credential_kind', [
  'api_key',
  'access_token',
  'webhook_secret',
]);

/**
 * Secrets for a channel account, encrypted with SecretBox (AES-256-GCM) bound to
 * "<tenant>:channel:<account>:<kind>". `channel_accounts.credential_ref` names the row
 * ("chcred:<id>"); the value never leaves the server. There is deliberately no kind for
 * passwords: OTA passwords are never requested or stored (ADR 0005).
 */
export const channelCredentials = pgTable(
  'channel_credentials',
  {
    id: id(),
    tenantId: tenantId(),
    channelAccountId: uuid('channel_account_id').notNull(),
    kind: channelCredentialKind('kind').notNull(),
    // field key the adapter asked for, e.g. "apiKey"
    fieldKey: text('field_key').notNull(),
    encryptedValue: text('encrypted_value').notNull(),
    // last 4 characters, for "ends in …" display; null for webhook secrets
    hint: text('hint'),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'channel_credentials_account_fk',
      columns: [t.tenantId, t.channelAccountId],
      foreignColumns: [channelAccounts.tenantId, channelAccounts.id],
    }).onDelete('cascade'),
    unique('channel_credentials_account_field_key').on(t.channelAccountId, t.fieldKey),
    check('channel_credentials_value_encrypted', sql`${t.encryptedValue} like 'v1.%'`),
  ],
);

export const channelListings = pgTable(
  'channel_listings',
  {
    id: id(),
    tenantId: tenantId(),
    channelAccountId: uuid('channel_account_id').notNull(),
    externalListingId: text('external_listing_id').notNull(),
    name: text('name'),
    url: text('url'),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'channel_listings_account_fk',
      columns: [t.tenantId, t.channelAccountId],
      foreignColumns: [channelAccounts.tenantId, channelAccounts.id],
    }).onDelete('cascade'),
    unique('channel_listings_tenant_id_id_key').on(t.tenantId, t.id),
    unique('channel_listings_account_external_key').on(t.channelAccountId, t.externalListingId),
  ],
);

export const channelMappings = pgTable(
  'channel_mappings',
  {
    id: id(),
    tenantId: tenantId(),
    channelListingId: uuid('channel_listing_id').notNull(),
    unitId: uuid('unit_id').notNull(),
    ratePlanId: uuid('rate_plan_id'),
    syncAvailability: boolean('sync_availability').notNull().default(false),
    syncRates: boolean('sync_rates').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'channel_mappings_listing_fk',
      columns: [t.tenantId, t.channelListingId],
      foreignColumns: [channelListings.tenantId, channelListings.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'channel_mappings_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'channel_mappings_rate_plan_fk',
      columns: [t.tenantId, t.ratePlanId],
      foreignColumns: [ratePlans.tenantId, ratePlans.id],
    }).onDelete('restrict'),
    uniqueIndex('channel_mappings_one_active_per_listing')
      .on(t.channelListingId)
      .where(sql`${t.isActive}`),
    index('channel_mappings_unit_idx').on(t.tenantId, t.unitId),
  ],
);

export const syncJobStatus = pgEnum('sync_job_status', [
  'queued',
  'running',
  'succeeded',
  'failed',
  'dead',
]);

/**
 * Channel sync queue and its user-visible record (Prompt 11). Jobs are claimed by
 * app_claim_due_sync_jobs (SKIP LOCKED + lease), retried with backoff until max_attempts,
 * then 'dead'. idempotency_key de-duplicates repeated requests and webhook deliveries.
 */
export const syncJobs = pgTable(
  'sync_jobs',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    channelAccountId: uuid('channel_account_id'),
    calendarFeedId: uuid('calendar_feed_id'),
    jobType: text('job_type').notNull(),
    status: syncJobStatus('status').notNull().default('queued'),
    idempotencyKey: text('idempotency_key').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    lastError: text('last_error'),
    payload: jsonb('payload'),
    result: jsonb('result'),
    // who asked: 'user' (button), 'webhook', 'schedule', 'system'
    trigger: text('trigger').notNull().default('user'),
    requestedBy: uuid('requested_by'),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'sync_jobs_account_fk',
      columns: [t.tenantId, t.channelAccountId],
      foreignColumns: [channelAccounts.tenantId, channelAccounts.id],
    }).onDelete('cascade'),
    unique('sync_jobs_tenant_id_id_key').on(t.tenantId, t.id),
    unique('sync_jobs_idempotency_key').on(t.tenantId, t.idempotencyKey),
    index('sync_jobs_status_idx').on(t.status, t.runAfter),
    index('sync_jobs_account_idx').on(t.tenantId, t.channelAccountId, t.createdAt),
    check('sync_jobs_attempts', sql`${t.attempts} >= 0 and ${t.maxAttempts} >= 1`),
  ],
);

export const logLevel = pgEnum('log_level', ['info', 'warn', 'error']);

export const syncLogs = pgTable(
  'sync_logs',
  {
    id: id(),
    tenantId: tenantId(),
    syncJobId: uuid('sync_job_id').notNull(),
    level: logLevel('level').notNull().default('info'),
    message: text('message').notNull(),
    details: jsonb('details'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'sync_logs_job_fk',
      columns: [t.tenantId, t.syncJobId],
      foreignColumns: [syncJobs.tenantId, syncJobs.id],
    }).onDelete('cascade'),
    index('sync_logs_job_idx').on(t.tenantId, t.syncJobId, t.createdAt),
  ],
);

export const webhookEventStatus = pgEnum('webhook_event_status', [
  'received',
  'processed',
  'failed',
  'ignored',
]);

/**
 * Inbound webhooks (payment provider, future OTAs). tenant_id is null until the event is
 * matched to a tenant; RLS hides unmatched events from the app role, so they are handled
 * only by the platform (owner-role) processor. Unique (provider, event_id) de-duplicates.
 */
export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    channelAccountId: uuid('channel_account_id'),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    signatureValid: boolean('signature_valid').notNull(),
    status: webhookEventStatus('status').notNull().default('received'),
    payload: jsonb('payload').notNull(),
    error: text('error'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    // Platform webhooks (payments): unique per provider. Channel webhooks: unique per
    // account, because two workspaces' accounts on the same OTA can see the same event id.
    uniqueIndex('webhook_events_provider_event_key')
      .on(t.provider, t.eventId)
      .where(sql`${t.channelAccountId} is null`),
    uniqueIndex('webhook_events_account_event_key')
      .on(t.channelAccountId, t.eventId)
      .where(sql`${t.channelAccountId} is not null`),
    foreignKey({
      name: 'webhook_events_account_fk',
      columns: [t.tenantId, t.channelAccountId],
      foreignColumns: [channelAccounts.tenantId, channelAccounts.id],
    }).onDelete('cascade'),
    index('webhook_events_status_idx').on(t.status, t.receivedAt),
  ],
);
