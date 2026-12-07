import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { todayIn } from '../bookings/dates.js';
import { ApiError } from '../common/errors/api-error.js';
import { DEV_SECRETS_KEY, SecretBox } from '../common/secret-box.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  channelAccounts,
  channelCredentials,
  channelListings,
  channelMappings,
  properties,
  syncJobs,
  syncLogs,
  tenants,
  units,
} from '../db/schema/index.js';
import { withTenant, type TenantContext } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import type { Capability, ChannelAdapter } from './adapters/types.js';
import { ADAPTERS, describe, getAdapter, supports } from './registry.js';
import {
  JOB_LABELS,
  type CreateAccountInput,
  type CredentialsInput,
  type JobType,
  type MappingInput,
  type UpdateAccountInput,
} from './schemas.js';

/** Capability a job type needs (none for connection tests and listing imports). */
export const JOB_CAPABILITY: Record<JobType, Capability | null> = {
  test_connection: null,
  import_listings: null,
  import_reservations: 'importReservations',
  push_availability: 'writeAvailability',
  push_rates: 'writeRates',
  push_restrictions: 'writeRestrictions',
  process_webhook: 'receiveWebhooks',
};

export const WEBHOOK_SECRET_FIELD = '__webhook_signing_secret';
const MAX_ATTEMPTS = 5;

export const credentialContext = (tenantId: string, accountId: string, field: string) =>
  `${tenantId}:channel:${accountId}:${field}`;

/**
 * Channel connections for a workspace (playbook Prompt 11): which channels exist and what
 * each can do, connection records, encrypted credentials, listing ↔ unit mapping, the sync
 * queue and its logs. Only adapters marked connectable can be connected; OTA adapters are
 * placeholders until partner approval, and iCal is configured under Calendar → Sync.
 */
@Injectable()
export class ChannelsService {
  readonly box: SecretBox;

  constructor(
    @Inject(DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.box = new SecretBox(env.SECRETS_ENCRYPTION_KEY ?? DEV_SECRETS_KEY);
  }

  get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx));
  }

  get mockEnabled() {
    return this.env.CHANNEL_MOCK_ENABLED === true;
  }

  webhookUrl(accountId: string) {
    return `${this.env.APP_PUBLIC_URL.replace(/\/$/, '')}/api/v1/channels/webhooks/${accountId}`;
  }

  /** The capability matrix: every channel and exactly what it supports. */
  catalogue() {
    return {
      mockEnabled: this.mockEnabled,
      channels: ADAPTERS.map((a) => describe(a, this.mockEnabled)),
    };
  }

  adapterFor(key: string): ChannelAdapter {
    const a = getAdapter(key);
    if (!a) throw new ApiError('NOT_FOUND', 'Unknown channel');
    return a;
  }

  // ------------------------------------------------------------------ accounts

  overview(actor: Actor) {
    return this.run(actor, async (tx) => {
      const accounts = await tx
        .select()
        .from(channelAccounts)
        .where(eq(channelAccounts.tenantId, actor.tenantId))
        .orderBy(asc(channelAccounts.createdAt));
      const ids = accounts.map((a) => a.id);
      const [listingCounts, jobCounts] = ids.length
        ? await Promise.all([
            tx
              .select({
                accountId: channelListings.channelAccountId,
                listings: sql<number>`count(distinct ${channelListings.id})::int`,
                mapped: sql<number>`count(distinct ${channelMappings.id}) filter (where ${channelMappings.isActive})::int`,
              })
              .from(channelListings)
              .leftJoin(
                channelMappings,
                and(
                  eq(channelMappings.tenantId, channelListings.tenantId),
                  eq(channelMappings.channelListingId, channelListings.id),
                ),
              )
              .where(
                and(
                  eq(channelListings.tenantId, actor.tenantId),
                  inArray(channelListings.channelAccountId, ids),
                ),
              )
              .groupBy(channelListings.channelAccountId),
            tx
              .select({
                accountId: syncJobs.channelAccountId,
                pending: sql<number>`count(*) filter (where ${syncJobs.status} in ('queued','running','failed'))::int`,
                dead: sql<number>`count(*) filter (where ${syncJobs.status} = 'dead' and ${syncJobs.createdAt} > now() - interval '7 days')::int`,
              })
              .from(syncJobs)
              .where(
                and(eq(syncJobs.tenantId, actor.tenantId), inArray(syncJobs.channelAccountId, ids)),
              )
              .groupBy(syncJobs.channelAccountId),
          ])
        : [[], []];
      return {
        ...this.catalogue(),
        accounts: accounts.map((a) => {
          const l = listingCounts.find((x) => x.accountId === a.id);
          const j = jobCounts.find((x) => x.accountId === a.id);
          return {
            ...this.accountView(a),
            listings: l?.listings ?? 0,
            mappedListings: l?.mapped ?? 0,
            pendingJobs: j?.pending ?? 0,
            failedJobs7d: j?.dead ?? 0,
          };
        }),
      };
    });
  }

  private accountView(a: typeof channelAccounts.$inferSelect) {
    const adapter = getAdapter(a.channelKey);
    return {
      id: a.id,
      channelKey: a.channelKey,
      channelName: adapter?.name ?? a.channelKey,
      displayName: a.displayName,
      status: a.status,
      externalAccountId: a.externalAccountId,
      hasCredentials: a.credentialRef !== null,
      lastSyncedAt: a.lastSyncedAt,
      lastCheckedAt: a.lastCheckedAt,
      lastError: a.lastError,
      capabilities: adapter ? { ...adapter.capabilities } : null,
      createdAt: a.createdAt,
    };
  }

  async loadAccount(tx: Transaction, actor: Pick<Actor, 'tenantId'>, id: string) {
    const [a] = await tx
      .select()
      .from(channelAccounts)
      .where(and(eq(channelAccounts.tenantId, actor.tenantId), eq(channelAccounts.id, id)));
    if (!a) throw new ApiError('NOT_FOUND', 'Connection not found');
    return a;
  }

  createAccount(actor: Actor, input: CreateAccountInput) {
    const adapter = getAdapter(input.channelKey);
    if (!adapter) {
      throw new ApiError('VALIDATION_FAILED', 'Unknown channel', [
        { path: 'channelKey', message: 'Unknown channel' },
      ]);
    }
    const d = describe(adapter, this.mockEnabled);
    if (!d.connectable) {
      const why =
        adapter.status === 'awaiting_partner_approval'
          ? `${adapter.name} cannot be connected yet: it needs partner API approval. Use iCal (dates only) or enter its bookings by hand.`
          : adapter.kind === 'ical'
            ? 'iCal calendars are set up per unit under Calendar → Sync.'
            : adapter.kind === 'mock'
              ? 'The mock connector is turned off on this server.'
              : `${adapter.name} is a booking source, not a connection.`;
      throw new ApiError('CONFLICT', why, { reason: 'not_connectable', status: adapter.status });
    }
    return this.run(actor, async (tx) => {
      const [row] = await tx
        .insert(channelAccounts)
        .values({
          tenantId: actor.tenantId,
          channelKey: adapter.key,
          displayName: input.displayName,
          status: 'not_connected',
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'channel_account.created',
        entityType: 'channel_account',
        entityId: row!.id,
        after: { channelKey: adapter.key, displayName: input.displayName },
      });
      return this.accountView(row!);
    });
  }

  updateAccount(actor: Actor, id: string, input: UpdateAccountInput) {
    return this.run(actor, async (tx) => {
      const before = await this.loadAccount(tx, actor, id);
      const set: Partial<typeof channelAccounts.$inferInsert> = { updatedAt: new Date() };
      if (input.displayName !== undefined) set.displayName = input.displayName;
      if (input.enabled === false) set.status = 'disabled';
      if (input.enabled === true && before.status === 'disabled') set.status = 'not_connected';
      const [after] = await tx
        .update(channelAccounts)
        .set(set)
        .where(and(eq(channelAccounts.tenantId, actor.tenantId), eq(channelAccounts.id, id)))
        .returning();
      if (input.enabled === false) {
        // Nothing runs for a disabled connection; queued work is cancelled, not left behind.
        await tx
          .update(syncJobs)
          .set({ status: 'dead', lastError: 'Connection disabled', finishedAt: new Date() })
          .where(
            and(
              eq(syncJobs.tenantId, actor.tenantId),
              eq(syncJobs.channelAccountId, id),
              inArray(syncJobs.status, ['queued', 'failed']),
            ),
          );
      }
      await recordAudit(tx, actor, {
        action: 'channel_account.updated',
        entityType: 'channel_account',
        entityId: id,
        before: { displayName: before.displayName, status: before.status },
        after: { displayName: after!.displayName, status: after!.status },
      });
      return this.accountView(after!);
    });
  }

  getAccount(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const a = await this.loadAccount(tx, actor, id);
      const adapter = this.adapterFor(a.channelKey);
      const [creds, listings, unitRows, jobs] = await Promise.all([
        tx
          .select({
            fieldKey: channelCredentials.fieldKey,
            kind: channelCredentials.kind,
            hint: channelCredentials.hint,
            updatedAt: channelCredentials.updatedAt,
          })
          .from(channelCredentials)
          .where(
            and(
              eq(channelCredentials.tenantId, actor.tenantId),
              eq(channelCredentials.channelAccountId, id),
            ),
          ),
        tx
          .select({
            id: channelListings.id,
            externalListingId: channelListings.externalListingId,
            name: channelListings.name,
            url: channelListings.url,
            mappingId: channelMappings.id,
            unitId: channelMappings.unitId,
            syncAvailability: channelMappings.syncAvailability,
            syncRates: channelMappings.syncRates,
          })
          .from(channelListings)
          .leftJoin(
            channelMappings,
            and(
              eq(channelMappings.tenantId, channelListings.tenantId),
              eq(channelMappings.channelListingId, channelListings.id),
              eq(channelMappings.isActive, true),
            ),
          )
          .where(
            and(
              eq(channelListings.tenantId, actor.tenantId),
              eq(channelListings.channelAccountId, id),
            ),
          )
          .orderBy(asc(channelListings.externalListingId)),
        tx
          .select({
            id: units.id,
            code: units.code,
            name: units.name,
            propertyName: properties.name,
          })
          .from(units)
          .innerJoin(
            properties,
            and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
          )
          .where(
            and(
              eq(units.tenantId, actor.tenantId),
              eq(units.status, 'active'),
              eq(properties.status, 'active'),
            ),
          )
          .orderBy(asc(properties.name), asc(units.code)),
        this.jobRows(tx, actor, { accountId: id }, 20),
      ]);
      const webhook = creds.find((c) => c.fieldKey === WEBHOOK_SECRET_FIELD);
      return {
        account: this.accountView(a),
        channel: describe(adapter, this.mockEnabled),
        credentials: adapter.credentialFields.map((f) => {
          const c = creds.find((x) => x.fieldKey === f.key);
          return { ...f, set: Boolean(c), hint: c?.hint ?? null, updatedAt: c?.updatedAt ?? null };
        }),
        webhook: supports(adapter, 'receiveWebhooks')
          ? {
              url: this.webhookUrl(id),
              signature: adapter.webhookSignature,
              secretSet: Boolean(webhook),
              secretSetAt: webhook?.updatedAt ?? null,
            }
          : null,
        listings: listings.map((l) => ({
          id: l.id,
          externalListingId: l.externalListingId,
          name: l.name,
          url: l.url,
          mapping: l.mappingId
            ? {
                unitId: l.unitId!,
                syncAvailability: l.syncAvailability!,
                syncRates: l.syncRates!,
              }
            : null,
        })),
        units: unitRows,
        jobs,
      };
    });
  }

  // ------------------------------------------------------------------ credentials

  private async storeSecret(
    tx: Transaction,
    actor: Actor,
    accountId: string,
    fieldKey: string,
    kind: 'api_key' | 'access_token' | 'webhook_secret',
    value: string,
  ) {
    const encryptedValue = this.box.encrypt(
      value,
      credentialContext(actor.tenantId, accountId, fieldKey),
    );
    const hint = kind === 'webhook_secret' ? null : value.slice(-4);
    const [row] = await tx
      .insert(channelCredentials)
      .values({
        tenantId: actor.tenantId,
        channelAccountId: accountId,
        kind,
        fieldKey,
        encryptedValue,
        hint,
      })
      .onConflictDoUpdate({
        target: [channelCredentials.channelAccountId, channelCredentials.fieldKey],
        set: { encryptedValue, hint, kind, updatedAt: new Date() },
      })
      .returning({ id: channelCredentials.id });
    return row!.id;
  }

  /** Stores credentials encrypted, then queues a connection test. Values are never returned. */
  async setCredentials(actor: Actor, id: string, input: CredentialsInput) {
    const result = await this.run(actor, async (tx) => {
      const a = await this.loadAccount(tx, actor, id);
      if (a.status === 'disabled') throw new ApiError('CONFLICT', 'This connection is disabled');
      const adapter = this.adapterFor(a.channelKey);
      const allowed = new Map(adapter.credentialFields.map((f) => [f.key, f]));
      const bad = Object.keys(input.values).filter((k) => !allowed.has(k));
      if (bad.length) {
        throw new ApiError(
          'VALIDATION_FAILED',
          'Request validation failed',
          bad.map((k) => ({
            path: `values.${k}`,
            message: `${adapter.name} does not use this field`,
          })),
        );
      }
      let firstRef: string | null = null;
      for (const [k, v] of Object.entries(input.values)) {
        const ref = await this.storeSecret(tx, actor, id, k, allowed.get(k)!.kind, v);
        firstRef ??= ref;
      }
      await tx
        .update(channelAccounts)
        .set({
          credentialRef: a.credentialRef ?? `chcred:${firstRef}`,
          status: 'not_connected',
          lastError: null,
          updatedAt: new Date(),
        })
        .where(and(eq(channelAccounts.tenantId, actor.tenantId), eq(channelAccounts.id, id)));
      await recordAudit(tx, actor, {
        action: 'channel_account.credentials_set',
        entityType: 'channel_account',
        entityId: id,
        // Field names only; values never reach the audit log.
        after: { fields: Object.keys(input.values) },
      });
      return { fields: Object.keys(input.values) };
    });
    // Every credential change is tested afresh (never de-duplicated against an older test).
    const job = await this.enqueue(actor, id, 'test_connection', {
      trigger: 'system',
      idempotencyKey: `credentials:${id}:${randomBytes(8).toString('hex')}`,
    });
    return { ...result, job };
  }

  /** New webhook signing secret, shown once. The previous one stops working at once. */
  rotateWebhookSecret(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const a = await this.loadAccount(tx, actor, id);
      const adapter = this.adapterFor(a.channelKey);
      if (!supports(adapter, 'receiveWebhooks')) {
        throw new ApiError('CONFLICT', `${adapter.name} does not send webhooks`);
      }
      const secret = `whsec_${randomBytes(24).toString('base64url')}`;
      await this.storeSecret(tx, actor, id, WEBHOOK_SECRET_FIELD, 'webhook_secret', secret);
      await recordAudit(tx, actor, {
        action: 'channel_account.webhook_secret_rotated',
        entityType: 'channel_account',
        entityId: id,
      });
      return { url: this.webhookUrl(id), secret };
    });
  }

  /** Decrypted secrets for a job or webhook check. Server-side only. */
  async readSecrets(tx: Transaction, tenantId: string, accountId: string) {
    const rows = await tx
      .select({ fieldKey: channelCredentials.fieldKey, value: channelCredentials.encryptedValue })
      .from(channelCredentials)
      .where(
        and(
          eq(channelCredentials.tenantId, tenantId),
          eq(channelCredentials.channelAccountId, accountId),
        ),
      );
    const out: Record<string, string> = {};
    for (const r of rows) {
      out[r.fieldKey] = this.box.decrypt(
        r.value,
        credentialContext(tenantId, accountId, r.fieldKey),
      );
    }
    return out;
  }

  // ------------------------------------------------------------------ mapping

  setMapping(actor: Actor, listingId: string, input: MappingInput) {
    return this.run(actor, async (tx) => {
      const [listing] = await tx
        .select()
        .from(channelListings)
        .where(
          and(eq(channelListings.tenantId, actor.tenantId), eq(channelListings.id, listingId)),
        );
      if (!listing) throw new ApiError('NOT_FOUND', 'Listing not found');
      const account = await this.loadAccount(tx, actor, listing.channelAccountId);
      const adapter = this.adapterFor(account.channelKey);
      if (input.syncAvailability && !supports(adapter, 'writeAvailability')) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'syncAvailability', message: `${adapter.name} cannot receive availability` },
        ]);
      }
      if (input.syncRates && !supports(adapter, 'writeRates')) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'syncRates', message: `${adapter.name} cannot receive rates` },
        ]);
      }
      if (input.unitId) {
        const [u] = await tx
          .select({ id: units.id, status: units.status })
          .from(units)
          .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, input.unitId)));
        if (!u || u.status !== 'active') {
          throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
            { path: 'unitId', message: 'Choose an active unit' },
          ]);
        }
        // One unit ↔ one listing per connection, or the same nights would be sold twice.
        const [taken] = await tx
          .select({ externalListingId: channelListings.externalListingId })
          .from(channelMappings)
          .innerJoin(
            channelListings,
            and(
              eq(channelListings.tenantId, channelMappings.tenantId),
              eq(channelListings.id, channelMappings.channelListingId),
            ),
          )
          .where(
            and(
              eq(channelMappings.tenantId, actor.tenantId),
              eq(channelMappings.unitId, input.unitId),
              eq(channelMappings.isActive, true),
              eq(channelListings.channelAccountId, account.id),
              sql`${channelListings.id} <> ${listingId}`,
            ),
          );
        if (taken) {
          throw new ApiError(
            'CONFLICT',
            `This unit is already mapped to listing ${taken.externalListingId} on this connection`,
          );
        }
      }
      await tx
        .update(channelMappings)
        .set({ isActive: false, updatedAt: new Date() })
        .where(
          and(
            eq(channelMappings.tenantId, actor.tenantId),
            eq(channelMappings.channelListingId, listingId),
            eq(channelMappings.isActive, true),
          ),
        );
      if (input.unitId) {
        await tx.insert(channelMappings).values({
          tenantId: actor.tenantId,
          channelListingId: listingId,
          unitId: input.unitId,
          syncAvailability: input.syncAvailability,
          syncRates: input.syncRates,
          isActive: true,
        });
      }
      await recordAudit(tx, actor, {
        action: 'channel_listing.mapped',
        entityType: 'channel_listing',
        entityId: listingId,
        after: { ...input },
      });
      return { listingId, mapping: input.unitId ? input : null };
    });
  }

  // ------------------------------------------------------------------ queue

  /**
   * Queues a sync job. Refused when the channel does not declare the capability the job
   * needs. With the same idempotency key (per workspace), the existing job is returned
   * instead of a new one: double clicks and repeated webhook deliveries do nothing twice.
   */
  enqueue(
    actor: TenantContext,
    accountId: string,
    type: JobType,
    opts: {
      idempotencyKey?: string;
      payload?: unknown;
      trigger?: 'user' | 'webhook' | 'schedule' | 'system';
      tx?: Transaction;
    } = {},
  ) {
    const go = async (tx: Transaction) => {
      const a = await this.loadAccount(tx, actor, accountId);
      if (a.status === 'disabled') throw new ApiError('CONFLICT', 'This connection is disabled');
      const adapter = this.adapterFor(a.channelKey);
      const need = JOB_CAPABILITY[type];
      if (need && !supports(adapter, need)) {
        throw new ApiError(
          'CONFLICT',
          `${adapter.name} does not support “${JOB_LABELS[type].toLowerCase()}”`,
          { reason: 'capability_not_supported', capability: need },
        );
      }
      if (type !== 'test_connection' && !a.credentialRef && adapter.credentialFields.length) {
        throw new ApiError('CONFLICT', 'Add the connection’s credentials first');
      }
      // Default key: one job of each type per connection per minute.
      const key = opts.idempotencyKey ?? `${type}:${accountId}:${Math.floor(Date.now() / 60_000)}`;
      const inserted = await tx
        .insert(syncJobs)
        .values({
          tenantId: actor.tenantId,
          channelAccountId: accountId,
          jobType: type,
          status: 'queued',
          idempotencyKey: key,
          maxAttempts: MAX_ATTEMPTS,
          payload: opts.payload ?? null,
          trigger: opts.trigger ?? 'user',
          requestedBy: actor.actorUserId ?? null,
        })
        .onConflictDoNothing({ target: [syncJobs.tenantId, syncJobs.idempotencyKey] })
        .returning({ id: syncJobs.id });
      if (inserted[0]) {
        await tx.insert(syncLogs).values({
          tenantId: actor.tenantId,
          syncJobId: inserted[0].id,
          level: 'info',
          message: `${JOB_LABELS[type]} queued (${opts.trigger ?? 'user'})`,
        });
        return { id: inserted[0].id, deduplicated: false };
      }
      const [existing] = await tx
        .select({ id: syncJobs.id })
        .from(syncJobs)
        .where(and(eq(syncJobs.tenantId, actor.tenantId), eq(syncJobs.idempotencyKey, key)));
      return { id: existing!.id, deduplicated: true };
    };
    return opts.tx ? go(opts.tx) : withTenant(this.db, actor, go);
  }

  /** Puts a failed or dead job back in the queue with fresh attempts. */
  retryJob(actor: Actor, jobId: string) {
    return this.run(actor, async (tx) => {
      const [j] = await tx
        .select()
        .from(syncJobs)
        .where(and(eq(syncJobs.tenantId, actor.tenantId), eq(syncJobs.id, jobId)));
      if (!j || !j.channelAccountId) throw new ApiError('NOT_FOUND', 'Job not found');
      if (!['failed', 'dead'].includes(j.status)) {
        throw new ApiError('CONFLICT', 'Only failed jobs can be retried');
      }
      const a = await this.loadAccount(tx, actor, j.channelAccountId);
      if (a.status === 'disabled') throw new ApiError('CONFLICT', 'This connection is disabled');
      await tx
        .update(syncJobs)
        .set({
          status: 'queued',
          attempts: 0,
          runAfter: new Date(),
          finishedAt: null,
          updatedAt: new Date(),
        })
        .where(and(eq(syncJobs.tenantId, actor.tenantId), eq(syncJobs.id, jobId)));
      await tx.insert(syncLogs).values({
        tenantId: actor.tenantId,
        syncJobId: jobId,
        level: 'info',
        message: 'Retry requested',
      });
      return { id: jobId };
    });
  }

  private async jobRows(
    tx: Transaction,
    actor: Actor,
    filter: { accountId?: string; jobId?: string },
    limit: number,
  ) {
    const rows = await tx
      .select({
        id: syncJobs.id,
        channelAccountId: syncJobs.channelAccountId,
        accountName: channelAccounts.displayName,
        jobType: syncJobs.jobType,
        status: syncJobs.status,
        trigger: syncJobs.trigger,
        attempts: syncJobs.attempts,
        maxAttempts: syncJobs.maxAttempts,
        runAfter: syncJobs.runAfter,
        startedAt: syncJobs.startedAt,
        finishedAt: syncJobs.finishedAt,
        lastError: syncJobs.lastError,
        result: syncJobs.result,
        createdAt: syncJobs.createdAt,
      })
      .from(syncJobs)
      .innerJoin(
        channelAccounts,
        and(
          eq(channelAccounts.tenantId, syncJobs.tenantId),
          eq(channelAccounts.id, syncJobs.channelAccountId),
        ),
      )
      .where(
        and(
          eq(syncJobs.tenantId, actor.tenantId),
          filter.accountId ? eq(syncJobs.channelAccountId, filter.accountId) : undefined,
          filter.jobId ? eq(syncJobs.id, filter.jobId) : undefined,
        ),
      )
      .orderBy(desc(syncJobs.createdAt))
      .limit(limit);
    return rows.map((r) => ({ ...r, label: JOB_LABELS[r.jobType as JobType] ?? r.jobType }));
  }

  listJobs(actor: Actor, q: { accountId?: string; limit: number }) {
    return this.run(actor, async (tx) => ({
      items: await this.jobRows(tx, actor, { accountId: q.accountId }, q.limit),
    }));
  }

  getJob(actor: Actor, jobId: string) {
    return this.run(actor, async (tx) => {
      const [job] = await this.jobRows(tx, actor, { jobId }, 1);
      if (!job) throw new ApiError('NOT_FOUND', 'Job not found');
      const logs = await tx
        .select({
          id: syncLogs.id,
          level: syncLogs.level,
          message: syncLogs.message,
          details: syncLogs.details,
          createdAt: syncLogs.createdAt,
        })
        .from(syncLogs)
        .where(and(eq(syncLogs.tenantId, actor.tenantId), eq(syncLogs.syncJobId, jobId)))
        .orderBy(asc(syncLogs.createdAt), asc(syncLogs.id));
      return { job, logs };
    });
  }

  async workspaceToday(tx: Transaction, tenantId: string) {
    const [t] = await tx
      .select({ tz: tenants.defaultTimeZone })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    return todayIn(t?.tz ?? 'Asia/Kolkata');
  }
}
