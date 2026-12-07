import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import { BookingsService } from '../bookings/bookings.service.js';
import { CalendarService } from '../calendar/calendar.service.js';
import { ApiError } from '../common/errors/api-error.js';
import type { Transaction } from '../db/client.js';
import {
  bookingChannelRefs,
  bookings,
  channelAccounts,
  channelListings,
  channelMappings,
  syncJobs,
  syncLogs,
  webhookEvents,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import { addDays } from '../pricing/engine.js';
import { PricingService } from '../pricing/pricing.service.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  AdapterError,
  type AdapterContext,
  type ChannelAdapter,
  type ExternalReservation,
  type WebhookEvent,
} from './adapters/types.js';
import { ChannelsService } from './channels.service.js';
import { JOB_LABELS, PUSH_DAYS, type JobType } from './schemas.js';
import { safeErrorForLog } from '../common/logging/logging.js';

const LEASE_SECONDS = 300;

/** Retry delay after the nth failed attempt: 30 s, 1 min, 2 min, 4 min … capped at 1 h. */
export function backoffSeconds(attempt: number, retryAfter?: number) {
  const exp = Math.min(3600, 30 * 2 ** Math.max(0, attempt - 1));
  return Math.max(exp, Math.min(3600, retryAfter ?? 0));
}

type Log = { level: 'info' | 'warn' | 'error'; message: string; details?: unknown };

interface Job {
  id: string;
  tenantId: string;
  accountId: string;
  type: JobType;
  attempts: number;
  maxAttempts: number;
  payload: unknown;
  requestedBy: string | null;
}

/**
 * Background actor for a job: acts for the workspace on behalf of whoever queued the job
 * (null for webhooks and the scheduler), so audit entries show who or what made a change.
 */
const systemActor = (tenantId: string, userId: string | null, jobId: string): Actor =>
  ({
    tenantId,
    actorUserId: userId,
    role: 'owner',
    requestId: `sync:${jobId}`,
  }) as unknown as Actor;

/**
 * Runs channel sync jobs. Claims due jobs across workspaces (SKIP LOCKED + lease), calls the
 * adapter outside any database transaction, then records the result. Adapter errors marked
 * temporary or rate-limited are retried with exponential backoff until max_attempts; anything
 * else stops the job ("dead") and authentication errors put the connection in "error".
 */
@Injectable()
export class ChannelSyncService {
  constructor(
    private readonly channels: ChannelsService,
    private readonly bookingsSvc: BookingsService,
    private readonly calendar: CalendarService,
    private readonly pricing: PricingService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('ChannelSync');
  }

  private get db() {
    return this.channels.db;
  }

  /** Claims and runs up to `limit` due jobs. Returns how many were claimed. */
  async runDue(limit = 10): Promise<number> {
    const { rows } = await this.db.execute<{ tenant_id: string; job_id: string }>(
      sql`select * from app_claim_due_sync_jobs(${limit}::int, ${LEASE_SECONDS}::int)`,
    );
    for (const r of rows) {
      try {
        await this.runJob(r.tenant_id, r.job_id);
      } catch (e) {
        this.logger.warn({ jobId: r.job_id, error: safeErrorForLog(e) }, 'channel job crashed');
      }
    }
    return rows.length;
  }

  /** Runs until nothing is due (tests and the "run now" path). */
  async drain(max = 50) {
    let total = 0;
    for (let i = 0; i < max; i++) {
      const n = await this.runDue(10);
      total += n;
      if (n === 0) break;
    }
    return total;
  }

  private async runJob(tenantId: string, jobId: string) {
    const loaded = await withTenant(this.db, { tenantId }, async (tx) => {
      const [j] = await tx
        .select()
        .from(syncJobs)
        .where(and(eq(syncJobs.tenantId, tenantId), eq(syncJobs.id, jobId)));
      if (!j?.channelAccountId) return null;
      const account = await this.channels.loadAccount(tx, { tenantId }, j.channelAccountId);
      const credentials = await this.channels.readSecrets(tx, tenantId, account.id);
      const today = await this.channels.workspaceToday(tx, tenantId);
      return { j, account, credentials, today };
    });
    if (!loaded) return;
    const { j, account, credentials, today } = loaded;
    const job: Job = {
      id: j.id,
      tenantId,
      accountId: account.id,
      type: j.jobType as JobType,
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      payload: j.payload,
      requestedBy: j.requestedBy,
    };
    const adapter = this.channels.adapterFor(account.channelKey);
    const ctx: AdapterContext = {
      accountId: account.id,
      externalAccountId: account.externalAccountId,
      credentials,
      attempt: job.attempts,
      today,
    };
    const logs: Log[] = [
      {
        level: 'info',
        message: `${JOB_LABELS[job.type]}: attempt ${job.attempts} of ${job.maxAttempts}`,
      },
    ];
    try {
      const result = await this.handle(job, adapter, ctx, logs);
      await this.finish(job, 'succeeded', logs, { result });
    } catch (e) {
      const ae =
        e instanceof AdapterError
          ? e
          : e instanceof ApiError
            ? new AdapterError('permanent', e.message)
            : new AdapterError('temporary', e instanceof Error ? e.message : String(e));
      const retry = ae.retryable && job.attempts < job.maxAttempts;
      logs.push({ level: 'error', message: ae.message, details: { code: ae.code } });
      if (retry) {
        const wait = backoffSeconds(job.attempts, ae.retryAfterSeconds);
        logs.push({ level: 'info', message: `Will retry in ${wait} seconds` });
        await this.finish(job, 'failed', logs, { error: ae, retryInSeconds: wait });
      } else {
        if (ae.retryable) logs.push({ level: 'error', message: 'No attempts left; giving up' });
        await this.finish(job, 'dead', logs, { error: ae });
      }
    }
  }

  private async finish(
    job: Job,
    status: 'succeeded' | 'failed' | 'dead',
    logs: Log[],
    o: { result?: unknown; error?: AdapterError; retryInSeconds?: number },
  ) {
    await withTenant(this.db, { tenantId: job.tenantId }, async (tx) => {
      const now = new Date();
      await tx
        .update(syncJobs)
        .set({
          status,
          result: (o.result as object | undefined) ?? null,
          lastError: o.error?.message ?? null,
          finishedAt: status === 'failed' ? null : now,
          runAfter: o.retryInSeconds ? new Date(now.getTime() + o.retryInSeconds * 1000) : now,
          updatedAt: now,
        })
        .where(and(eq(syncJobs.tenantId, job.tenantId), eq(syncJobs.id, job.id)));
      await tx.insert(syncLogs).values(
        logs.map((l) => ({
          tenantId: job.tenantId,
          syncJobId: job.id,
          level: l.level,
          message: l.message.slice(0, 2000),
          details: (l.details as object | undefined) ?? null,
        })),
      );
      // Connection health follows the latest outcome; only auth problems or a dead job mark
      // it as an error, a pending retry does not.
      const account: Partial<typeof channelAccounts.$inferInsert> = {
        lastCheckedAt: now,
        updatedAt: now,
      };
      if (status === 'succeeded') {
        Object.assign(account, { status: 'connected', lastError: null });
        if (job.type !== 'test_connection') account.lastSyncedAt = now;
      } else if (status === 'dead' || o.error?.code === 'auth') {
        Object.assign(account, { status: 'error', lastError: o.error?.message ?? 'Sync failed' });
      }
      await tx
        .update(channelAccounts)
        .set(account)
        .where(
          and(
            eq(channelAccounts.tenantId, job.tenantId),
            eq(channelAccounts.id, job.accountId),
            sql`${channelAccounts.status} <> 'disabled'`,
          ),
        );
    });
  }

  // ------------------------------------------------------------------ handlers

  private handle(job: Job, a: ChannelAdapter, ctx: AdapterContext, logs: Log[]): Promise<unknown> {
    const need = <K extends keyof ChannelAdapter>(k: K) => {
      const fn = a[k];
      if (typeof fn !== 'function') {
        throw new AdapterError('not_supported', `${a.name} does not support this`);
      }
      return fn as NonNullable<ChannelAdapter[K]>;
    };
    switch (job.type) {
      case 'test_connection':
        return this.testConnection(job, ctx, need('testConnection'), logs);
      case 'import_listings':
        return this.importListings(job, ctx, need('listListings'), logs);
      case 'import_reservations':
        return this.importReservations(job, ctx, need('importReservations'), logs);
      case 'push_availability':
        return this.pushAvailability(job, ctx, need('writeAvailability'), logs);
      case 'push_rates':
        return this.pushRates(job, ctx, need('writeRates'), logs);
      case 'push_restrictions':
        return this.pushRestrictions(job, ctx, need('writeRestrictions'), logs);
      case 'process_webhook':
        return this.processWebhook(job, logs);
    }
  }

  private async testConnection(
    job: Job,
    ctx: AdapterContext,
    fn: NonNullable<ChannelAdapter['testConnection']>,
    logs: Log[],
  ) {
    const r = await fn(ctx);
    await withTenant(this.db, { tenantId: job.tenantId }, (tx) =>
      tx
        .update(channelAccounts)
        .set({ externalAccountId: r.externalAccountId })
        .where(
          and(eq(channelAccounts.tenantId, job.tenantId), eq(channelAccounts.id, job.accountId)),
        ),
    );
    logs.push({ level: 'info', message: 'Connection works' });
    return { ok: true, externalAccountId: r.externalAccountId };
  }

  private async importListings(
    job: Job,
    ctx: AdapterContext,
    fn: NonNullable<ChannelAdapter['listListings']>,
    logs: Log[],
  ) {
    const listings = await fn(ctx);
    const created = await withTenant(this.db, { tenantId: job.tenantId }, async (tx) => {
      let n = 0;
      for (const l of listings) {
        const [row] = await tx
          .insert(channelListings)
          .values({
            tenantId: job.tenantId,
            channelAccountId: job.accountId,
            externalListingId: l.externalId,
            name: l.name,
            url: l.url ?? null,
          })
          .onConflictDoUpdate({
            target: [channelListings.channelAccountId, channelListings.externalListingId],
            set: { name: l.name, url: l.url ?? null, updatedAt: new Date() },
          })
          .returning({ inserted: sql<boolean>`xmax = 0` });
        if (row?.inserted) n++;
      }
      return n;
    });
    logs.push({
      level: 'info',
      message: `${listings.length} listing${listings.length === 1 ? '' : 's'} found, ${created} new`,
    });
    return { listings: listings.length, created };
  }

  /** Active mappings for this connection: external listing id → unit. */
  private mappings(tx: Transaction, job: Job) {
    return tx
      .select({
        listingId: channelListings.id,
        externalListingId: channelListings.externalListingId,
        unitId: channelMappings.unitId,
        syncAvailability: channelMappings.syncAvailability,
        syncRates: channelMappings.syncRates,
      })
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
          eq(channelMappings.tenantId, job.tenantId),
          eq(channelMappings.isActive, true),
          eq(channelListings.channelAccountId, job.accountId),
        ),
      );
  }

  private async importReservations(
    job: Job,
    ctx: AdapterContext,
    fn: NonNullable<ChannelAdapter['importReservations']>,
    logs: Log[],
  ) {
    const list = await fn(ctx, { from: ctx.today });
    const tally = {
      seen: list.length,
      created: 0,
      existing: 0,
      cancelled: 0,
      unmapped: 0,
      conflicts: 0,
    };
    for (const r of list) await this.applyReservation(job, r, tally, logs);
    logs.push({
      level: tally.conflicts ? 'warn' : 'info',
      message: `${tally.seen} reservations: ${tally.created} new, ${tally.existing} already imported, ${tally.cancelled} cancelled, ${tally.unmapped} on unmapped listings, ${tally.conflicts} could not be saved`,
    });
    return tally;
  }

  /** Creates or cancels one booking. Problems with one reservation never stop the others. */
  private async applyReservation(
    job: Job,
    r: ExternalReservation,
    tally: {
      created: number;
      existing: number;
      cancelled: number;
      unmapped: number;
      conflicts: number;
    },
    logs: Log[],
  ) {
    const actor = systemActor(job.tenantId, job.requestedBy, job.id);
    const [map, account] = await withTenant(this.db, actor, async (tx) => [
      (await this.mappings(tx, job)).find((m) => m.externalListingId === r.listingExternalId),
      await this.channels.loadAccount(tx, actor, job.accountId),
    ]);
    if (r.status === 'cancelled') {
      const hit = await withTenant(this.db, actor, (tx) =>
        tx
          .select({ id: bookings.id, status: bookings.status, reference: bookings.reference })
          .from(bookingChannelRefs)
          .innerJoin(
            bookings,
            and(
              eq(bookings.tenantId, bookingChannelRefs.tenantId),
              eq(bookings.id, bookingChannelRefs.bookingId),
            ),
          )
          .where(
            and(
              eq(bookingChannelRefs.tenantId, job.tenantId),
              eq(bookingChannelRefs.channelAccountId, job.accountId),
              eq(bookingChannelRefs.externalBookingId, r.externalId),
            ),
          ),
      );
      const b = hit[0];
      if (!b || b.status === 'cancelled') return;
      try {
        await this.bookingsSvc.cancel(actor, b.id, `Cancelled on ${account.displayName}`);
        tally.cancelled++;
        logs.push({ level: 'info', message: `Cancelled booking ${b.reference} (${r.externalId})` });
      } catch (e) {
        tally.conflicts++;
        logs.push({
          level: 'warn',
          message: `Could not cancel booking ${b.reference} (${r.externalId}): ${e instanceof Error ? e.message : String(e)}`,
        });
      }
      return;
    }
    if (!map) {
      tally.unmapped++;
      logs.push({
        level: 'warn',
        message: `Skipped ${r.externalId}: listing ${r.listingExternalId} is not mapped to a unit`,
      });
      return;
    }
    try {
      const res = await this.bookingsSvc.importExternal(
        actor,
        {
          unitId: map.unitId,
          checkIn: r.checkIn,
          checkOut: r.checkOut,
          adults: Math.max(1, r.adults),
          children: Math.max(0, r.children),
          infants: 0,
          guest: { fullName: r.guestName.length >= 2 ? r.guestName : 'Channel guest' },
          channelKey: account.channelKey,
          channelAccountId: account.id,
          externalBookingId: r.externalId,
          status: 'confirmed',
          internalNotes: `Imported from ${account.displayName}`,
          financials: r.total ? { roomRevenue: r.total } : {},
        } as Parameters<BookingsService['importExternal']>[1],
        { allowMock: account.channelKey === 'mock' },
      );
      if (res.created) {
        tally.created++;
        logs.push({
          level: 'info',
          message: `Imported ${r.externalId} as booking ${res.booking.reference}`,
        });
      } else tally.existing++;
    } catch (e) {
      // Usually the nights are already taken (double-booking prevention) or the unit is
      // archived. The booking is not saved; a person must resolve it.
      tally.conflicts++;
      logs.push({
        level: 'warn',
        message: `Could not import ${r.externalId} (${r.checkIn} to ${r.checkOut}): ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  private async pushAvailability(
    job: Job,
    ctx: AdapterContext,
    fn: NonNullable<ChannelAdapter['writeAvailability']>,
    logs: Log[],
  ) {
    const actor = systemActor(job.tenantId, job.requestedBy, job.id);
    const maps = (await withTenant(this.db, actor, (tx) => this.mappings(tx, job))).filter(
      (m) => m.syncAvailability,
    );
    if (!maps.length)
      logs.push({ level: 'warn', message: 'No mapped listings with availability sync on' });
    let days = 0;
    for (const m of maps) {
      const a = await this.calendar.availability(actor, {
        unitId: m.unitId,
        from: ctx.today,
        to: addDays(ctx.today, PUSH_DAYS),
      });
      const out = a.dates.map((d: { date: string; state: string }) => ({
        date: d.date,
        available: d.state === 'available',
      }));
      const r = await fn(ctx, m.externalListingId, out);
      days += r.accepted;
      logs.push({
        level: 'info',
        message: `${m.externalListingId}: sent ${out.length} nights (${out.filter((d) => !d.available).length} unavailable)`,
      });
    }
    return { listings: maps.length, nights: days };
  }

  private async pricedDays(actor: Actor, unitId: string, today: string) {
    const c = await this.pricing.calendar(actor, {
      unitId,
      from: today,
      to: addDays(today, PUSH_DAYS),
    });
    return { currency: c.unit.currency as string, days: c.days };
  }

  private async pushRates(
    job: Job,
    ctx: AdapterContext,
    fn: NonNullable<ChannelAdapter['writeRates']>,
    logs: Log[],
  ) {
    const actor = systemActor(job.tenantId, job.requestedBy, job.id);
    const maps = (await withTenant(this.db, actor, (tx) => this.mappings(tx, job))).filter(
      (m) => m.syncRates,
    );
    if (!maps.length) logs.push({ level: 'warn', message: 'No mapped listings with rate sync on' });
    let nights = 0;
    for (const m of maps) {
      const { currency, days } = await this.pricedDays(actor, m.unitId, ctx.today);
      const r = await fn(
        ctx,
        m.externalListingId,
        days.map((d) => ({ date: d.date, amount: d.price, currency })),
      );
      nights += r.accepted;
      logs.push({
        level: 'info',
        message: `${m.externalListingId}: sent ${days.length} nightly prices`,
      });
    }
    return { listings: maps.length, nights };
  }

  private async pushRestrictions(
    job: Job,
    ctx: AdapterContext,
    fn: NonNullable<ChannelAdapter['writeRestrictions']>,
    logs: Log[],
  ) {
    const actor = systemActor(job.tenantId, job.requestedBy, job.id);
    const maps = (await withTenant(this.db, actor, (tx) => this.mappings(tx, job))).filter(
      (m) => m.syncRates,
    );
    if (!maps.length) logs.push({ level: 'warn', message: 'No mapped listings with rate sync on' });
    let nights = 0;
    for (const m of maps) {
      const { days } = await this.pricedDays(actor, m.unitId, ctx.today);
      const r = await fn(
        ctx,
        m.externalListingId,
        days.map((d) => ({
          date: d.date,
          minStay: d.minStay,
          closedToArrival: d.closed,
          closedToDeparture: false,
        })),
      );
      nights += r.accepted;
      logs.push({
        level: 'info',
        message: `${m.externalListingId}: sent ${days.length} nights of restrictions`,
      });
    }
    return { listings: maps.length, nights };
  }

  private async processWebhook(job: Job, logs: Log[]) {
    const p = job.payload as { webhookEventId?: string; event?: WebhookEvent } | null;
    if (!p?.webhookEventId || !p.event)
      throw new AdapterError('permanent', 'Webhook job has no event');
    const tally = { seen: 1, created: 0, existing: 0, cancelled: 0, unmapped: 0, conflicts: 0 };
    const e = p.event;
    let status: 'processed' | 'ignored' | 'failed' = 'processed';
    if (e.type === 'other' || !e.reservation) {
      status = 'ignored';
      logs.push({ level: 'info', message: `Event ${e.eventId} (${e.type}) needs no action` });
    } else if (e.type === 'reservation.modified') {
      // Changing a stay automatically could move a guest onto taken nights; flag it instead.
      status = 'processed';
      logs.push({
        level: 'warn',
        message: `Reservation ${e.reservation.externalId} was changed on the channel: check its dates and guests by hand`,
      });
    } else {
      await this.applyReservation(job, e.reservation, tally, logs);
      if (tally.conflicts) status = 'failed';
    }
    await withTenant(this.db, { tenantId: job.tenantId }, (tx) =>
      tx
        .update(webhookEvents)
        .set({
          status,
          processedAt: new Date(),
          error: status === 'failed' ? 'See sync log' : null,
        })
        .where(
          and(eq(webhookEvents.tenantId, job.tenantId), eq(webhookEvents.id, p.webhookEventId!)),
        ),
    );
    return { eventId: e.eventId, type: e.type, ...tally };
  }
}
