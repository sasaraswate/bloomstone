import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, gte, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import { todayIn } from '../bookings/dates.js';
import { ApiError } from '../common/errors/api-error.js';
import { DEV_SECRETS_KEY, SecretBox } from '../common/secret-box.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  bookings,
  calendarFeeds,
  calendarSyncRuns,
  channels,
  inventoryBlocks,
  properties,
  units,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import { addDaysIso, buildIcs, IcsParseError, parseIcs, type ExportEvent } from './ics.js';
import { checkFeedUrl, FeedFetchError, type FetchOptions, type FetchResult } from './safe-fetch.js';
import type {
  CreateExportFeedInput,
  CreateImportFeedInput,
  UpdateImportFeedInput,
} from './schemas.js';
import { safeErrorForLog } from '../common/logging/logging.js';

/** How the API fetches a feed; tests replace it to serve local fixture files. */
export type FeedFetcher = (url: string, opts: FetchOptions) => Promise<FetchResult>;
export const FEED_FETCHER = Symbol('FEED_FETCHER');

/** A feed is marked "error" after this many failed syncs in a row (it keeps retrying). */
export const ERROR_AFTER_FAILURES = 3;
const MAX_BACKOFF_MINUTES = 24 * 60;
const MANUAL_SYNC_COOLDOWN_MS = 30_000;
/** Imported events further ahead than this are ignored (keeps feeds bounded). */
const HORIZON_DAYS = 3 * 366;
const MAX_CHANGES_LOGGED = 200;
/** Export window: stays ending up to a week ago, and up to two years ahead. */
const EXPORT_PAST_DAYS = 7;
const EXPORT_FUTURE_DAYS = 2 * 366;

export type SyncTrigger = 'manual' | 'scheduled';

interface Change {
  action: 'created' | 'updated' | 'removed';
  uid: string;
  startDate: string;
  endDate: string;
}

export const hashFeedToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Same feed URL → same fingerprint (scheme/host case-insensitive, fragment ignored). */
export function fingerprintUrl(url: URL): string {
  const norm = `${url.protocol}//${url.host.toLowerCase()}${url.pathname}${url.search}`;
  return createHash('sha256').update(norm).digest('hex');
}

/** Retry delay after `failures` consecutive failures: interval × 2^(n−1), 5 min to 24 h. */
export function backoffMinutes(pollIntervalMinutes: number, failures: number): number {
  const raw = pollIntervalMinutes * 2 ** Math.max(0, failures - 1);
  return Math.max(5, Math.min(MAX_BACKOFF_MINUTES, raw));
}

const minutesFromNow = (m: number, jitter = 0.1) =>
  new Date(Date.now() + m * 60_000 * (1 + Math.random() * jitter));

@Injectable()
export class IcalService {
  private readonly box: SecretBox;

  constructor(
    @Inject(DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(ENV) private readonly env: Env,
    @Inject(FEED_FETCHER) private readonly fetcher: FeedFetcher,
    private readonly logger: PinoLogger,
  ) {
    this.box = new SecretBox(env.SECRETS_ENCRYPTION_KEY ?? DEV_SECRETS_KEY);
    this.logger.setContext('IcalSync');
  }

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private get fetchOptions(): FetchOptions {
    return { allowPrivateNetwork: this.env.ICAL_ALLOW_PRIVATE_NETWORK };
  }

  private urlContext = (tenantId: string, feedId: string) => `calendar_feed:${tenantId}:${feedId}`;

  exportUrl(token: string) {
    return `${this.env.APP_PUBLIC_URL.replace(/\/$/, '')}/api/v1/ical/${token}.ics`;
  }

  // ------------------------------------------------------------------ reading

  async list(actor: Actor) {
    return withTenant(this.db, actor, async (tx) => {
      const rows = await tx
        .select({
          id: calendarFeeds.id,
          unitId: calendarFeeds.unitId,
          unitCode: units.code,
          unitName: units.name,
          propertyId: properties.id,
          propertyName: properties.name,
          direction: calendarFeeds.direction,
          label: calendarFeeds.label,
          sourceKey: calendarFeeds.sourceKey,
          sourceName: channels.name,
          urlHost: calendarFeeds.urlHost,
          status: calendarFeeds.status,
          pollIntervalMinutes: calendarFeeds.pollIntervalMinutes,
          lastAttemptAt: calendarFeeds.lastAttemptAt,
          lastSuccessAt: calendarFeeds.lastSuccessAt,
          nextRunAt: calendarFeeds.nextRunAt,
          lastError: calendarFeeds.lastError,
          lastHttpStatus: calendarFeeds.lastHttpStatus,
          consecutiveFailures: calendarFeeds.consecutiveFailures,
          createdAt: calendarFeeds.createdAt,
        })
        .from(calendarFeeds)
        .innerJoin(
          units,
          and(eq(units.tenantId, calendarFeeds.tenantId), eq(units.id, calendarFeeds.unitId)),
        )
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .leftJoin(channels, eq(channels.key, calendarFeeds.sourceKey))
        .where(and(eq(calendarFeeds.tenantId, actor.tenantId), ne(calendarFeeds.status, 'revoked')))
        .orderBy(properties.name, units.code, calendarFeeds.createdAt);

      const importIds = rows.filter((r) => r.direction === 'import').map((r) => r.id);
      const blockCounts = importIds.length
        ? await tx
            .select({ feedId: inventoryBlocks.calendarFeedId, n: sql<number>`count(*)::int` })
            .from(inventoryBlocks)
            .where(
              and(
                eq(inventoryBlocks.tenantId, actor.tenantId),
                inArray(inventoryBlocks.calendarFeedId, importIds),
                eq(inventoryBlocks.status, 'active'),
                gt(inventoryBlocks.endDate, sql`current_date`),
              ),
            )
            .groupBy(inventoryBlocks.calendarFeedId)
        : [];
      const counts = new Map(blockCounts.map((c) => [c.feedId, c.n]));
      const now = Date.now();
      const strip = ({ direction: _d, ...r }: (typeof rows)[number]) => r;
      return {
        imports: rows
          .filter((r) => r.direction === 'import')
          .map((r) => ({
            ...strip(r),
            upcomingBlocks: counts.get(r.id) ?? 0,
            stale:
              r.status !== 'paused' &&
              (!r.lastSuccessAt ||
                now - r.lastSuccessAt.getTime() > 3 * r.pollIntervalMinutes * 60_000),
          })),
        exports: rows
          .filter((r) => r.direction === 'export')
          .map((r) => {
            const { lastSuccessAt, ...rest } = strip(r);
            return {
              id: rest.id,
              unitId: rest.unitId,
              unitCode: rest.unitCode,
              unitName: rest.unitName,
              propertyId: rest.propertyId,
              propertyName: rest.propertyName,
              label: rest.label,
              sourceKey: rest.sourceKey,
              sourceName: rest.sourceName,
              status: rest.status,
              createdAt: rest.createdAt,
              lastFetchedAt: lastSuccessAt,
            };
          }),
      };
    });
  }

  async runs(actor: Actor, feedId: string) {
    return withTenant(this.db, actor, async (tx) => {
      await this.loadFeed(tx, actor.tenantId, feedId, 'import');
      return {
        items: await tx
          .select()
          .from(calendarSyncRuns)
          .where(
            and(
              eq(calendarSyncRuns.tenantId, actor.tenantId),
              eq(calendarSyncRuns.calendarFeedId, feedId),
            ),
          )
          .orderBy(desc(calendarSyncRuns.startedAt))
          .limit(20),
      };
    });
  }

  private async loadFeed(
    tx: Transaction,
    tenantId: string,
    id: string,
    direction?: 'import' | 'export',
  ) {
    const [feed] = await tx
      .select()
      .from(calendarFeeds)
      .where(
        and(
          eq(calendarFeeds.tenantId, tenantId),
          eq(calendarFeeds.id, id),
          ne(calendarFeeds.status, 'revoked'),
        ),
      );
    if (!feed || (direction && feed.direction !== direction)) {
      throw new ApiError('NOT_FOUND', 'Calendar link not found');
    }
    return feed;
  }

  private async loadUnit(tx: Transaction, tenantId: string, unitId: string) {
    const [u] = await tx
      .select({
        id: units.id,
        code: units.code,
        status: units.status,
        timeZone: properties.timeZone,
      })
      .from(units)
      .innerJoin(
        properties,
        and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
      )
      .where(and(eq(units.tenantId, tenantId), eq(units.id, unitId)));
    if (!u) throw new ApiError('NOT_FOUND', 'Unit not found');
    if (u.status === 'archived') {
      throw new ApiError('CONFLICT', 'This unit is archived', [
        { path: 'unitId', message: 'unit is archived' },
      ]);
    }
    return u;
  }

  private async assertSource(tx: Transaction, key: string) {
    const [c] = await tx.select({ key: channels.key }).from(channels).where(eq(channels.key, key));
    if (!c) {
      throw new ApiError('VALIDATION_FAILED', 'Unknown source', [
        { path: 'sourceKey', message: 'unknown source' },
      ]);
    }
  }

  private checkUrl(raw: string) {
    try {
      return checkFeedUrl(raw, this.fetchOptions);
    } catch (e) {
      const msg = e instanceof FeedFetchError ? e.message : 'Invalid link';
      throw new ApiError('VALIDATION_FAILED', msg, [{ path: 'url', message: msg }]);
    }
  }

  // ------------------------------------------------------------------ import feeds

  async createImport(actor: Actor, input: CreateImportFeedInput) {
    const url = this.checkUrl(input.url);
    const feed = await withTenant(this.db, actor, async (tx) => {
      await this.loadUnit(tx, actor.tenantId, input.unitId);
      await this.assertSource(tx, input.sourceKey);
      const [{ name: sourceName } = { name: input.sourceKey }] = await tx
        .select({ name: channels.name })
        .from(channels)
        .where(eq(channels.key, input.sourceKey));
      const id = crypto.randomUUID();
      try {
        const [row] = await tx
          .insert(calendarFeeds)
          .values({
            id,
            tenantId: actor.tenantId,
            unitId: input.unitId,
            direction: 'import',
            label: input.label ?? sourceName,
            sourceKey: input.sourceKey,
            url: this.box.encrypt(url.toString(), this.urlContext(actor.tenantId, id)),
            urlHost: url.hostname,
            urlFingerprint: fingerprintUrl(url),
            pollIntervalMinutes: input.pollIntervalMinutes,
            nextRunAt: new Date(),
          })
          .returning({ id: calendarFeeds.id });
        await recordAudit(tx, actor, {
          action: 'calendar_feed.created',
          entityType: 'calendar_feed',
          entityId: row!.id,
          after: {
            direction: 'import',
            unitId: input.unitId,
            sourceKey: input.sourceKey,
            host: url.hostname,
            pollIntervalMinutes: input.pollIntervalMinutes,
          },
        });
        return row!;
      } catch (e) {
        if (
          (e as { code?: string }).code === '23505' ||
          (e as { cause?: { code?: string } }).cause?.code === '23505'
        ) {
          throw new ApiError('CONFLICT', 'This calendar link is already connected to this unit', [
            { path: 'url', message: 'already connected to this unit' },
          ]);
        }
        throw e;
      }
    });
    // First sync straight away so the user sees the result; a failure keeps the feed.
    const run = await this.runSync(actor.tenantId, feed.id, 'manual');
    return { id: feed.id, run };
  }

  async updateImport(actor: Actor, feedId: string, input: UpdateImportFeedInput) {
    const url = input.url ? this.checkUrl(input.url) : null;
    await withTenant(this.db, actor, async (tx) => {
      const feed = await this.loadFeed(tx, actor.tenantId, feedId, 'import');
      const patch: Partial<typeof calendarFeeds.$inferInsert> = {};
      if (input.label !== undefined) patch.label = input.label ?? feed.label;
      if (input.pollIntervalMinutes !== undefined)
        patch.pollIntervalMinutes = input.pollIntervalMinutes;
      if (url) {
        patch.url = this.box.encrypt(url.toString(), this.urlContext(actor.tenantId, feedId));
        patch.urlHost = url.hostname;
        patch.urlFingerprint = fingerprintUrl(url);
        patch.etag = null;
        patch.lastModified = null;
        patch.nextRunAt = new Date();
      }
      if (input.paused === true) patch.status = 'paused';
      if (input.paused === false && feed.status === 'paused') {
        patch.status = 'active';
        patch.consecutiveFailures = 0;
        patch.nextRunAt = new Date();
      }
      try {
        await tx
          .update(calendarFeeds)
          .set(patch)
          .where(and(eq(calendarFeeds.tenantId, actor.tenantId), eq(calendarFeeds.id, feedId)));
      } catch (e) {
        if (
          (e as { cause?: { code?: string } }).cause?.code === '23505' ||
          (e as { code?: string }).code === '23505'
        ) {
          throw new ApiError('CONFLICT', 'This calendar link is already connected to this unit', [
            { path: 'url', message: 'already connected to this unit' },
          ]);
        }
        throw e;
      }
      await recordAudit(tx, actor, {
        action: 'calendar_feed.updated',
        entityType: 'calendar_feed',
        entityId: feedId,
        before: {
          label: feed.label,
          pollIntervalMinutes: feed.pollIntervalMinutes,
          status: feed.status,
          host: feed.urlHost,
        },
        after: {
          label: patch.label ?? feed.label,
          pollIntervalMinutes: patch.pollIntervalMinutes ?? feed.pollIntervalMinutes,
          status: patch.status ?? feed.status,
          host: patch.urlHost ?? feed.urlHost,
          urlChanged: Boolean(url),
        },
      });
    });
    return { ok: true };
  }

  /**
   * Disconnect an import feed (its upcoming blocks are released) or revoke an export link
   * (the URL stops working at once). Rows are kept for history.
   */
  async remove(actor: Actor, feedId: string) {
    return withTenant(this.db, actor, async (tx) => {
      const feed = await this.loadFeed(tx, actor.tenantId, feedId);
      await tx
        .update(calendarFeeds)
        .set({ status: 'revoked', revokedAt: new Date(), nextRunAt: null })
        .where(and(eq(calendarFeeds.tenantId, actor.tenantId), eq(calendarFeeds.id, feedId)));
      let released = 0;
      if (feed.direction === 'import') {
        const rows = await tx
          .update(inventoryBlocks)
          .set({ status: 'cancelled' })
          .where(
            and(
              eq(inventoryBlocks.tenantId, actor.tenantId),
              eq(inventoryBlocks.calendarFeedId, feedId),
              eq(inventoryBlocks.status, 'active'),
            ),
          )
          .returning({ id: inventoryBlocks.id });
        released = rows.length;
      }
      await recordAudit(tx, actor, {
        action:
          feed.direction === 'import' ? 'calendar_feed.disconnected' : 'calendar_feed.revoked',
        entityType: 'calendar_feed',
        entityId: feedId,
        before: { status: feed.status },
        after: { status: 'revoked', blocksReleased: released },
      });
      return { ok: true, blocksReleased: released };
    });
  }

  async syncNow(actor: Actor, feedId: string) {
    const feed = await withTenant(this.db, actor, (tx) =>
      this.loadFeed(tx, actor.tenantId, feedId, 'import'),
    );
    if (feed.lastAttemptAt && Date.now() - feed.lastAttemptAt.getTime() < MANUAL_SYNC_COOLDOWN_MS) {
      throw new ApiError(
        'RATE_LIMITED',
        'This calendar was synced a moment ago. Try again in a few seconds.',
      );
    }
    return this.runSync(actor.tenantId, feedId, 'manual');
  }

  /**
   * One sync of an import feed: download (outside any transaction), parse, then apply the
   * changes in one transaction. A failed download or a file that is not an iCalendar
   * changes no blocks; it is logged and retried with backoff.
   */
  async runSync(tenantId: string, feedId: string, trigger: SyncTrigger) {
    const ctx = { tenantId };
    const prep = await withTenant(this.db, ctx, async (tx) => {
      const [feed] = await tx
        .select({ feed: calendarFeeds, timeZone: properties.timeZone })
        .from(calendarFeeds)
        .innerJoin(
          units,
          and(eq(units.tenantId, calendarFeeds.tenantId), eq(units.id, calendarFeeds.unitId)),
        )
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .where(
          and(
            eq(calendarFeeds.tenantId, tenantId),
            eq(calendarFeeds.id, feedId),
            eq(calendarFeeds.direction, 'import'),
          ),
        );
      if (!feed || feed.feed.status === 'revoked') return null;
      if (trigger === 'scheduled' && feed.feed.status === 'paused') return null;
      const [run] = await tx
        .insert(calendarSyncRuns)
        .values({ tenantId, calendarFeedId: feedId, trigger })
        .returning({ id: calendarSyncRuns.id });
      await tx
        .update(calendarFeeds)
        .set({ lastAttemptAt: new Date() })
        .where(and(eq(calendarFeeds.tenantId, tenantId), eq(calendarFeeds.id, feedId)));
      return { ...feed, runId: run!.id };
    });
    if (!prep) throw new ApiError('NOT_FOUND', 'Calendar link not found');
    const { feed, timeZone, runId } = prep;

    let fetched: FetchResult;
    let parsed: ReturnType<typeof parseIcs> | null = null;
    try {
      const url = this.box.decrypt(feed.url!, this.urlContext(tenantId, feedId));
      fetched = await this.fetcher(url, {
        ...this.fetchOptions,
        etag: feed.etag,
        lastModified: feed.lastModified,
      });
      if (fetched.status === 200) parsed = parseIcs(fetched.body, timeZone);
    } catch (e) {
      return this.recordFailure(tenantId, feed, runId, e);
    }

    return withTenant(this.db, ctx, async (tx) => {
      // Lock the feed row: a manual and a scheduled sync of the same feed apply one at a time.
      await tx.execute(sql`select 1 from calendar_feeds where id = ${feedId} for update`);
      const today = todayIn(timeZone);
      const changes: Change[] = [];
      let created = 0;
      let updated = 0;
      let removed = 0;
      let skipped = 0;
      let seen = 0;

      if (parsed) {
        const horizon = addDaysIso(today, HORIZON_DAYS);
        const wanted = new Map<
          string,
          { startDate: string; endDate: string; summary: string | null }
        >();
        seen = parsed.events.length;
        skipped = parsed.skipped.length;
        for (const ev of parsed.events) {
          if (ev.cancelled) continue; // treated like a deleted event
          if (ev.endDate <= today || ev.startDate > horizon) {
            skipped++;
            continue;
          }
          const prev = wanted.get(ev.uid);
          wanted.set(
            ev.uid,
            prev
              ? {
                  startDate: prev.startDate < ev.startDate ? prev.startDate : ev.startDate,
                  endDate: prev.endDate > ev.endDate ? prev.endDate : ev.endDate,
                  summary: prev.summary ?? ev.summary,
                }
              : { startDate: ev.startDate, endDate: ev.endDate, summary: ev.summary },
          );
        }
        const uids = [...wanted.keys()];
        const existing = await tx
          .select()
          .from(inventoryBlocks)
          .where(
            and(
              eq(inventoryBlocks.tenantId, tenantId),
              eq(inventoryBlocks.calendarFeedId, feedId),
              uids.length
                ? or(gt(inventoryBlocks.endDate, today), inArray(inventoryBlocks.externalUid, uids))
                : gt(inventoryBlocks.endDate, today),
            ),
          );
        const byUid = new Map(existing.map((b) => [b.externalUid!, b]));
        const log = (c: Change) => {
          if (changes.length < MAX_CHANGES_LOGGED) changes.push(c);
        };

        for (const [uid, ev] of wanted) {
          const row = byUid.get(uid);
          if (!row) {
            await tx.insert(inventoryBlocks).values({
              tenantId,
              unitId: feed.unitId,
              blockType: 'external',
              startDate: ev.startDate,
              endDate: ev.endDate,
              calendarFeedId: feedId,
              externalUid: uid,
              externalSummary: ev.summary,
            });
            created++;
            log({ action: 'created', uid, startDate: ev.startDate, endDate: ev.endDate });
          } else if (
            row.status !== 'active' ||
            row.startDate !== ev.startDate ||
            row.endDate !== ev.endDate ||
            row.externalSummary !== ev.summary
          ) {
            await tx
              .update(inventoryBlocks)
              .set({
                status: 'active',
                startDate: ev.startDate,
                endDate: ev.endDate,
                externalSummary: ev.summary,
              })
              .where(and(eq(inventoryBlocks.tenantId, tenantId), eq(inventoryBlocks.id, row.id)));
            updated++;
            log({ action: 'updated', uid, startDate: ev.startDate, endDate: ev.endDate });
          }
        }
        // Upcoming blocks whose event disappeared (or was cancelled) from the feed.
        for (const row of existing) {
          if (row.status === 'active' && row.endDate > today && !wanted.has(row.externalUid!)) {
            await tx
              .update(inventoryBlocks)
              .set({ status: 'cancelled' })
              .where(and(eq(inventoryBlocks.tenantId, tenantId), eq(inventoryBlocks.id, row.id)));
            removed++;
            log({
              action: 'removed',
              uid: row.externalUid!,
              startDate: row.startDate,
              endDate: row.endDate,
            });
          }
        }
      }

      const notModified = fetched.status === 304;
      await tx
        .update(calendarSyncRuns)
        .set({
          status: 'succeeded',
          finishedAt: new Date(),
          httpStatus: fetched.status,
          notModified,
          eventsSeen: seen,
          eventsSkipped: skipped,
          blocksCreated: created,
          blocksUpdated: updated,
          blocksRemoved: removed,
          changes,
        })
        .where(and(eq(calendarSyncRuns.tenantId, tenantId), eq(calendarSyncRuns.id, runId)));
      await tx
        .update(calendarFeeds)
        .set({
          status: feed.status === 'paused' ? 'paused' : 'active',
          lastSuccessAt: new Date(),
          lastError: null,
          lastHttpStatus: fetched.status,
          consecutiveFailures: 0,
          etag: fetched.etag,
          lastModified: fetched.lastModified,
          nextRunAt: minutesFromNow(feed.pollIntervalMinutes),
        })
        .where(and(eq(calendarFeeds.tenantId, tenantId), eq(calendarFeeds.id, feedId)));
      this.logger.info(
        { tenantId, feedId, trigger, created, updated, removed, skipped, notModified },
        'iCal sync succeeded',
      );
      return {
        id: runId,
        status: 'succeeded' as const,
        notModified,
        eventsSeen: seen,
        eventsSkipped: skipped,
        blocksCreated: created,
        blocksUpdated: updated,
        blocksRemoved: removed,
        changes,
        error: null,
      };
    });
  }

  private async recordFailure(
    tenantId: string,
    feed: typeof calendarFeeds.$inferSelect,
    runId: string,
    e: unknown,
  ) {
    const message =
      e instanceof FeedFetchError || e instanceof IcsParseError
        ? e.message
        : 'The calendar could not be read.';
    const httpStatus = e instanceof FeedFetchError ? e.httpStatus : null;
    if (!(e instanceof FeedFetchError || e instanceof IcsParseError)) {
      this.logger.warn(
        { error: safeErrorForLog(e), feedId: feed.id },
        'unexpected iCal sync error',
      );
    }
    const failures = feed.consecutiveFailures + 1;
    await withTenant(this.db, { tenantId }, async (tx) => {
      await tx
        .update(calendarSyncRuns)
        .set({ status: 'failed', finishedAt: new Date(), httpStatus, error: message })
        .where(and(eq(calendarSyncRuns.tenantId, tenantId), eq(calendarSyncRuns.id, runId)));
      await tx
        .update(calendarFeeds)
        .set({
          status:
            feed.status === 'paused'
              ? 'paused'
              : failures >= ERROR_AFTER_FAILURES
                ? 'error'
                : 'active',
          consecutiveFailures: failures,
          lastError: message,
          lastHttpStatus: httpStatus,
          nextRunAt: minutesFromNow(backoffMinutes(feed.pollIntervalMinutes, failures), 0.2),
        })
        .where(and(eq(calendarFeeds.tenantId, tenantId), eq(calendarFeeds.id, feed.id)));
    });
    this.logger.info(
      { tenantId, feedId: feed.id, failures, reason: (e as { reason?: string }).reason },
      'iCal sync failed',
    );
    return {
      id: runId,
      status: 'failed' as const,
      notModified: false,
      eventsSeen: 0,
      eventsSkipped: 0,
      blocksCreated: 0,
      blocksUpdated: 0,
      blocksRemoved: 0,
      changes: [] as Change[],
      error: message,
    };
  }

  /** Scheduler entry point: claim due feeds across tenants and sync them one by one. */
  async syncDue(limit = 10): Promise<number> {
    const { rows } = await this.db.execute<{ tenant_id: string; feed_id: string }>(
      sql`select * from app_claim_due_calendar_feeds(${limit}::int, 300)`,
    );
    for (const r of rows) {
      try {
        await this.runSync(r.tenant_id, r.feed_id, 'scheduled');
      } catch (e) {
        this.logger.warn(
          { feedId: r.feed_id, error: safeErrorForLog(e) },
          'scheduled iCal sync crashed',
        );
      }
    }
    return rows.length;
  }

  // ------------------------------------------------------------------ export feeds

  async createExport(actor: Actor, input: CreateExportFeedInput) {
    return withTenant(this.db, actor, async (tx) => {
      const unit = await this.loadUnit(tx, actor.tenantId, input.unitId);
      if (input.sourceKey) await this.assertSource(tx, input.sourceKey);
      const sourceName = input.sourceKey
        ? ((
            await tx
              .select({ name: channels.name })
              .from(channels)
              .where(eq(channels.key, input.sourceKey))
          )[0]?.name ?? input.sourceKey)
        : null;
      const token = randomBytes(24).toString('base64url');
      const [row] = await tx
        .insert(calendarFeeds)
        .values({
          tenantId: actor.tenantId,
          unitId: input.unitId,
          direction: 'export',
          label:
            input.label ??
            (sourceName ? `${unit.code} for ${sourceName}` : `${unit.code} availability`),
          sourceKey: input.sourceKey ?? null,
          exportTokenHash: hashFeedToken(token),
        })
        .returning({ id: calendarFeeds.id });
      await recordAudit(tx, actor, {
        action: 'calendar_feed.created',
        entityType: 'calendar_feed',
        entityId: row!.id,
        after: { direction: 'export', unitId: input.unitId, sourceKey: input.sourceKey ?? null },
      });
      return { id: row!.id, url: this.exportUrl(token) };
    });
  }

  /** New secret link; the old one stops working immediately. */
  async rotateExport(actor: Actor, feedId: string) {
    return withTenant(this.db, actor, async (tx) => {
      await this.loadFeed(tx, actor.tenantId, feedId, 'export');
      const token = randomBytes(24).toString('base64url');
      await tx
        .update(calendarFeeds)
        .set({ exportTokenHash: hashFeedToken(token), lastSuccessAt: null, status: 'active' })
        .where(and(eq(calendarFeeds.tenantId, actor.tenantId), eq(calendarFeeds.id, feedId)));
      await recordAudit(tx, actor, {
        action: 'calendar_feed.rotated',
        entityType: 'calendar_feed',
        entityId: feedId,
      });
      return { id: feedId, url: this.exportUrl(token) };
    });
  }

  /**
   * Public feed body for a secret token, or null. Contains only dates and "Not available":
   * no guest names, references, prices or notes.
   */
  async renderExport(token: string): Promise<string | null> {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
    const { rows } = await this.db.execute<{
      tenant_id: string;
      feed_id: string;
      unit_id: string;
      source_key: string | null;
    }>(sql`select * from app_export_feed_by_token(${hashFeedToken(token)})`);
    const hit = rows[0];
    if (!hit) return null;
    return withTenant(this.db, { tenantId: hit.tenant_id }, async (tx) => {
      const [unit] = await tx
        .select({ code: units.code, timeZone: properties.timeZone })
        .from(units)
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .where(and(eq(units.tenantId, hit.tenant_id), eq(units.id, hit.unit_id)));
      if (!unit) return null;
      const today = todayIn(unit.timeZone);
      const from = addDaysIso(today, -EXPORT_PAST_DAYS);
      const to = addDaysIso(today, EXPORT_FUTURE_DAYS);
      const [stays, blocks] = await Promise.all([
        tx
          .select({
            id: bookings.id,
            startDate: bookings.checkIn,
            endDate: bookings.checkOut,
            updatedAt: bookings.updatedAt,
          })
          .from(bookings)
          .where(
            and(
              eq(bookings.tenantId, hit.tenant_id),
              eq(bookings.unitId, hit.unit_id),
              inArray(bookings.status, ['confirmed', 'checked_in', 'checked_out']),
              gte(bookings.checkOut, from),
              lte(bookings.checkIn, to),
            ),
          ),
        tx
          .select({
            id: inventoryBlocks.id,
            startDate: inventoryBlocks.startDate,
            endDate: inventoryBlocks.endDate,
            updatedAt: inventoryBlocks.updatedAt,
            blockType: inventoryBlocks.blockType,
            feedSource: calendarFeeds.sourceKey,
          })
          .from(inventoryBlocks)
          .leftJoin(
            calendarFeeds,
            and(
              eq(calendarFeeds.tenantId, inventoryBlocks.tenantId),
              eq(calendarFeeds.id, inventoryBlocks.calendarFeedId),
            ),
          )
          .where(
            and(
              eq(inventoryBlocks.tenantId, hit.tenant_id),
              eq(inventoryBlocks.unitId, hit.unit_id),
              eq(inventoryBlocks.status, 'active'),
              gte(inventoryBlocks.endDate, from),
              lte(inventoryBlocks.startDate, to),
            ),
          ),
      ]);
      const events: ExportEvent[] = [
        ...stays.map((s) => ({
          uid: `stay-${s.id}@bloomstone`,
          startDate: s.startDate,
          endDate: s.endDate,
          summary: 'Not available',
          lastModified: s.updatedAt,
        })),
        ...blocks
          // Do not echo a site's own blocks back to it.
          .filter(
            (b) =>
              !(b.blockType === 'external' && hit.source_key && b.feedSource === hit.source_key),
          )
          .map((b) => ({
            uid: `block-${b.id}@bloomstone`,
            startDate: b.startDate,
            endDate: b.endDate,
            summary: 'Not available',
            lastModified: b.updatedAt,
          })),
      ].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
      return buildIcs(`${unit.code} availability`, events);
    });
  }
}
