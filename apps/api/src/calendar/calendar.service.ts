import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, gte, inArray, lt, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import { todayIn } from '../bookings/dates.js';
import { nightsBetween } from '../bookings/schemas.js';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  bookings,
  calendarFeeds,
  channels,
  dailyAvailability,
  guests,
  inventoryBlocks,
  inventoryClaims,
  properties,
  tenants,
  units,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import { assertFree, isOverlapViolation } from '../inventory/availability.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  MAX_BLOCK_NIGHTS,
  type AvailabilityQuery,
  type CalendarQuery,
  type CreateBlockInput,
  type UpdateBlockInput,
} from './schemas.js';

type Block = typeof inventoryBlocks.$inferSelect;

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Statuses that occupy nights (mirrors the claim trigger). */
const HOLDING = ['confirmed', 'checked_in', 'checked_out'];
/** Bookings that are still live (inquiry/pending do not hold nights but can still clash). */
const LIVE = ['inquiry', 'pending', 'confirmed', 'checked_in'];
/** A feed is stale when it has not synced for this many poll intervals. */
const STALE_INTERVALS = 3;

function mapDbError(e: unknown): never {
  if (isOverlapViolation(e)) {
    throw new ApiError(
      'CONFLICT',
      'These dates overlap another confirmed booking or a block on this unit',
      {
        field: 'startDate',
        reason: 'overlap',
      },
    );
  }
  throw e;
}

export interface CalendarItem {
  id: string;
  kind: 'booking' | 'block';
  unitId: string;
  start: string;
  end: string;
}

/**
 * Central calendar (playbook Prompt 7): units × days with reservations, blocks, closed
 * nights, conflicts and sync freshness, plus the availability query. All availability
 * decisions are made here and in the database, never by the browser.
 */
@Injectable()
export class CalendarService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx)).catch(mapDbError);
  }

  // ------------------------------------------------------------------ calendar

  calendar(actor: Actor, q: CalendarQuery) {
    return this.run(actor, async (tx) => {
      const [t] = await tx
        .select({ tz: tenants.defaultTimeZone })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId));
      const unitConds: SQL[] = [
        eq(units.tenantId, actor.tenantId),
        ne(units.status, 'archived'),
        eq(properties.status, 'active'),
      ];
      if (q.propertyId) unitConds.push(eq(units.propertyId, q.propertyId));
      if (q.unitId) unitConds.push(eq(units.id, q.unitId));
      const unitRows = await tx
        .select({
          id: units.id,
          code: units.code,
          name: units.name,
          status: units.status,
          maxGuests: units.maxGuests,
          propertyId: properties.id,
          propertyName: properties.name,
          timeZone: properties.timeZone,
        })
        .from(units)
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .where(and(...unitConds))
        .orderBy(asc(properties.name), asc(units.code))
        .limit(200);
      const unitIds = unitRows.map((u) => u.id);
      if (unitIds.length === 0) {
        return {
          from: q.from,
          to: q.to,
          today: todayIn(t?.tz ?? 'Asia/Kolkata'),
          units: [],
          bookings: [],
          blocks: [],
          closed: [],
          conflicts: [],
          sync: { feeds: [], stale: 0, failing: 0 },
        };
      }

      const bookingConds: SQL[] = [
        eq(bookings.tenantId, actor.tenantId),
        inArray(bookings.unitId, unitIds),
        lt(bookings.checkIn, q.to),
        // >=: a stay departing on the first visible day is shown as a departure
        gte(bookings.checkOut, q.from),
      ];
      if (q.status?.length) bookingConds.push(inArray(bookings.status, q.status));
      else bookingConds.push(notInArray(bookings.status, ['cancelled', 'no_show']));
      if (q.channel) bookingConds.push(eq(bookings.channelKey, q.channel));

      const [bookingRows, blockRows, closedRows, feedRows] = await Promise.all([
        tx
          .select({
            id: bookings.id,
            reference: bookings.reference,
            unitId: bookings.unitId,
            status: bookings.status,
            paymentStatus: bookings.paymentStatus,
            checkIn: bookings.checkIn,
            checkOut: bookings.checkOut,
            nights: bookings.nights,
            adults: bookings.adults,
            children: bookings.children,
            channelKey: bookings.channelKey,
            channelName: channels.name,
            guestName: guests.fullName,
          })
          .from(bookings)
          .innerJoin(channels, eq(channels.key, bookings.channelKey))
          .leftJoin(
            guests,
            and(eq(guests.tenantId, bookings.tenantId), eq(guests.id, bookings.guestId)),
          )
          .where(and(...bookingConds))
          .orderBy(asc(bookings.checkIn)),
        tx
          .select({
            id: inventoryBlocks.id,
            unitId: inventoryBlocks.unitId,
            blockType: inventoryBlocks.blockType,
            startDate: inventoryBlocks.startDate,
            endDate: inventoryBlocks.endDate,
            reason: inventoryBlocks.reason,
            externalSummary: inventoryBlocks.externalSummary,
            calendarFeedId: inventoryBlocks.calendarFeedId,
          })
          .from(inventoryBlocks)
          .where(
            and(
              eq(inventoryBlocks.tenantId, actor.tenantId),
              inArray(inventoryBlocks.unitId, unitIds),
              eq(inventoryBlocks.status, 'active'),
              lt(inventoryBlocks.startDate, q.to),
              gte(inventoryBlocks.endDate, q.from),
            ),
          )
          .orderBy(asc(inventoryBlocks.startDate)),
        tx
          .select({ unitId: dailyAvailability.unitId, date: dailyAvailability.date })
          .from(dailyAvailability)
          .where(
            and(
              eq(dailyAvailability.tenantId, actor.tenantId),
              inArray(dailyAvailability.unitId, unitIds),
              eq(dailyAvailability.isOpen, false),
              gte(dailyAvailability.date, q.from),
              lt(dailyAvailability.date, q.to),
            ),
          ),
        tx
          .select({
            id: calendarFeeds.id,
            unitId: calendarFeeds.unitId,
            label: calendarFeeds.label,
            status: calendarFeeds.status,
            pollIntervalMinutes: calendarFeeds.pollIntervalMinutes,
            lastSuccessAt: calendarFeeds.lastSuccessAt,
            lastAttemptAt: calendarFeeds.lastAttemptAt,
            lastError: calendarFeeds.lastError,
          })
          .from(calendarFeeds)
          .where(
            and(
              eq(calendarFeeds.tenantId, actor.tenantId),
              inArray(calendarFeeds.unitId, unitIds),
              eq(calendarFeeds.direction, 'import'),
              ne(calendarFeeds.status, 'revoked'),
            ),
          ),
      ]);

      // Conflicts are judged on ALL live bookings in range, whatever the filters show.
      const live = await tx
        .select({
          id: bookings.id,
          reference: bookings.reference,
          unitId: bookings.unitId,
          status: bookings.status,
          checkIn: bookings.checkIn,
          checkOut: bookings.checkOut,
        })
        .from(bookings)
        .where(
          and(
            eq(bookings.tenantId, actor.tenantId),
            inArray(bookings.unitId, unitIds),
            inArray(bookings.status, [...LIVE, 'checked_out'] as (
              'inquiry' | 'pending' | 'confirmed' | 'checked_in' | 'checked_out'
            )[]),
            lt(bookings.checkIn, q.to),
            gt(bookings.checkOut, q.from),
          ),
        );
      const conflicts = findConflicts(live, blockRows, closedRows);

      const now = Date.now();
      const feeds = feedRows.map((f) => {
        const stale =
          f.status !== 'paused' &&
          (!f.lastSuccessAt ||
            now - f.lastSuccessAt.getTime() > STALE_INTERVALS * f.pollIntervalMinutes * 60_000);
        return { ...f, stale };
      });

      return {
        from: q.from,
        to: q.to,
        today: todayIn(t?.tz ?? 'Asia/Kolkata'),
        units: unitRows,
        bookings: bookingRows,
        blocks: blockRows,
        closed: closedRows,
        conflicts,
        sync: {
          feeds,
          stale: feeds.filter((f) => f.stale).length,
          failing: feeds.filter((f) => f.status === 'error').length,
        },
      };
    });
  }

  // ------------------------------------------------------------------ availability

  /** Night-by-night availability of one unit for [from, to). */
  availability(actor: Actor, q: AvailabilityQuery) {
    return this.run(actor, async (tx) => {
      const [unit] = await tx
        .select({ id: units.id, status: units.status, propertyStatus: properties.status })
        .from(units)
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, q.unitId)));
      if (!unit) throw new ApiError('NOT_FOUND', 'Unit not found');
      const range = sql`daterange(${q.from}::date, ${q.to}::date, '[)')`;
      const [claims, closed, tentative, external] = await Promise.all([
        tx
          .select({
            lower: sql<string>`lower(${inventoryClaims.nights})::text`,
            upper: sql<string>`upper(${inventoryClaims.nights})::text`,
            bookingId: inventoryClaims.bookingId,
            blockId: inventoryClaims.blockId,
            reference: bookings.reference,
            blockType: inventoryBlocks.blockType,
          })
          .from(inventoryClaims)
          .leftJoin(
            bookings,
            and(
              eq(bookings.tenantId, inventoryClaims.tenantId),
              eq(bookings.id, inventoryClaims.bookingId),
            ),
          )
          .leftJoin(
            inventoryBlocks,
            and(
              eq(inventoryBlocks.tenantId, inventoryClaims.tenantId),
              eq(inventoryBlocks.id, inventoryClaims.blockId),
            ),
          )
          .where(
            and(
              eq(inventoryClaims.tenantId, actor.tenantId),
              eq(inventoryClaims.unitId, q.unitId),
              sql`${inventoryClaims.nights} && ${range}`,
            ),
          ),
        tx
          .select({ date: dailyAvailability.date })
          .from(dailyAvailability)
          .where(
            and(
              eq(dailyAvailability.tenantId, actor.tenantId),
              eq(dailyAvailability.unitId, q.unitId),
              eq(dailyAvailability.isOpen, false),
              gte(dailyAvailability.date, q.from),
              lt(dailyAvailability.date, q.to),
            ),
          ),
        tx
          .select({
            reference: bookings.reference,
            checkIn: bookings.checkIn,
            checkOut: bookings.checkOut,
          })
          .from(bookings)
          .where(
            and(
              eq(bookings.tenantId, actor.tenantId),
              eq(bookings.unitId, q.unitId),
              inArray(bookings.status, ['inquiry', 'pending']),
              lt(bookings.checkIn, q.to),
              gt(bookings.checkOut, q.from),
            ),
          ),
        tx
          .select({
            startDate: inventoryBlocks.startDate,
            endDate: inventoryBlocks.endDate,
            summary: inventoryBlocks.externalSummary,
          })
          .from(inventoryBlocks)
          .where(
            and(
              eq(inventoryBlocks.tenantId, actor.tenantId),
              eq(inventoryBlocks.unitId, q.unitId),
              eq(inventoryBlocks.blockType, 'external'),
              eq(inventoryBlocks.status, 'active'),
              lt(inventoryBlocks.startDate, q.to),
              gt(inventoryBlocks.endDate, q.from),
            ),
          ),
      ]);
      const closedSet = new Set(closed.map((c) => c.date));
      const unitOpen = unit.status === 'active' && unit.propertyStatus === 'active';
      const nights = [];
      for (let d = q.from; d < q.to; d = addDays(d, 1)) {
        const claim = claims.find((c) => c.lower <= d && d < c.upper);
        const state = !unitOpen
          ? 'unavailable'
          : claim
            ? claim.bookingId
              ? 'booked'
              : 'blocked'
            : closedSet.has(d)
              ? 'closed'
              : 'available';
        nights.push({
          date: d,
          state,
          ...(claim?.reference ? { reference: claim.reference } : {}),
          ...(claim?.blockType ? { blockType: claim.blockType } : {}),
          tentative: tentative
            .filter((b) => b.checkIn <= d && d < b.checkOut)
            .map((b) => b.reference),
          external: external.some((b) => b.startDate <= d && d < b.endDate),
        });
      }
      return {
        unitId: q.unitId,
        from: q.from,
        to: q.to,
        nights: nights.length,
        available: nights.every((n) => n.state === 'available'),
        dates: nights,
      };
    });
  }

  // ------------------------------------------------------------------ blocks

  private async unitForBlock(tx: Transaction, actor: Actor, unitId: string) {
    const [u] = await tx
      .select({ id: units.id, status: units.status })
      .from(units)
      .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, unitId)));
    if (!u) {
      throw new ApiError('VALIDATION_FAILED', 'Unit not found', [
        { path: 'unitId', message: 'Unit not found' },
      ]);
    }
    if (u.status === 'archived') {
      throw new ApiError('VALIDATION_FAILED', 'This unit is archived', [
        { path: 'unitId', message: 'This unit is archived' },
      ]);
    }
    return u;
  }

  private async loadBlock(tx: Transaction, actor: Actor, id: string, lock = false) {
    const q = tx
      .select()
      .from(inventoryBlocks)
      .where(and(eq(inventoryBlocks.tenantId, actor.tenantId), eq(inventoryBlocks.id, id)));
    const [b] = lock ? await q.for('update') : await q;
    if (!b) throw new ApiError('NOT_FOUND', 'Block not found');
    return b;
  }

  private blockView(b: Block) {
    return {
      id: b.id,
      unitId: b.unitId,
      blockType: b.blockType,
      status: b.status,
      startDate: b.startDate,
      endDate: b.endDate,
      nights: nightsBetween(b.startDate, b.endDate),
      reason: b.reason,
      externalSummary: b.externalSummary,
      calendarFeedId: b.calendarFeedId,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
    };
  }

  getBlock(actor: Actor, id: string) {
    return this.run(actor, async (tx) => this.blockView(await this.loadBlock(tx, actor, id)));
  }

  createBlock(actor: Actor, input: CreateBlockInput) {
    return this.run(actor, async (tx) => {
      await this.unitForBlock(tx, actor, input.unitId);
      await assertFree(tx, actor.tenantId, input.unitId, input.startDate, input.endDate);
      const [b] = await tx
        .insert(inventoryBlocks)
        .values({
          tenantId: actor.tenantId,
          unitId: input.unitId,
          blockType: input.blockType,
          startDate: input.startDate,
          endDate: input.endDate,
          reason: input.reason ?? null,
          createdByUserId: actor.actorUserId,
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'block.created',
        entityType: 'inventory_block',
        entityId: b!.id,
        after: {
          unitId: b!.unitId,
          blockType: b!.blockType,
          startDate: b!.startDate,
          endDate: b!.endDate,
          reason: b!.reason,
        },
      });
      return this.blockView(b!);
    });
  }

  updateBlock(actor: Actor, id: string, input: UpdateBlockInput) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBlock(tx, actor, id, true);
      if (b.blockType === 'external') {
        throw new ApiError(
          'CONFLICT',
          'Blocks from an external calendar change only when that calendar changes',
        );
      }
      if (b.status !== 'active') throw new ApiError('CONFLICT', 'This block was removed');
      const next = {
        blockType: input.blockType ?? b.blockType,
        startDate: input.startDate ?? b.startDate,
        endDate: input.endDate ?? b.endDate,
        reason: input.reason !== undefined ? input.reason : b.reason,
      };
      if (next.endDate <= next.startDate) {
        throw new ApiError('VALIDATION_FAILED', 'The end date must be after the start date', [
          { path: 'endDate', message: 'The end date must be after the start date' },
        ]);
      }
      if (nightsBetween(next.startDate, next.endDate) > MAX_BLOCK_NIGHTS) {
        throw new ApiError(
          'VALIDATION_FAILED',
          `A block can be at most ${MAX_BLOCK_NIGHTS} nights`,
          [{ path: 'endDate', message: `A block can be at most ${MAX_BLOCK_NIGHTS} nights` }],
        );
      }
      await assertFree(tx, actor.tenantId, b.unitId, next.startDate, next.endDate, {
        excludeBlockId: b.id,
      });
      const [after] = await tx
        .update(inventoryBlocks)
        .set(next)
        .where(and(eq(inventoryBlocks.tenantId, actor.tenantId), eq(inventoryBlocks.id, b.id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'block.updated',
        entityType: 'inventory_block',
        entityId: b.id,
        before: {
          blockType: b.blockType,
          startDate: b.startDate,
          endDate: b.endDate,
          reason: b.reason,
        },
        after: next,
      });
      return this.blockView(after!);
    });
  }

  /** Remove a block (kept as cancelled for history); its nights are released. */
  cancelBlock(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBlock(tx, actor, id, true);
      if (b.blockType === 'external') {
        throw new ApiError(
          'CONFLICT',
          'Blocks from an external calendar are removed only when that calendar changes',
        );
      }
      if (b.status !== 'active') return this.blockView(b);
      const [after] = await tx
        .update(inventoryBlocks)
        .set({ status: 'cancelled' })
        .where(and(eq(inventoryBlocks.tenantId, actor.tenantId), eq(inventoryBlocks.id, b.id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'block.cancelled',
        entityType: 'inventory_block',
        entityId: b.id,
        before: { blockType: b.blockType, startDate: b.startDate, endDate: b.endDate },
      });
      return this.blockView(after!);
    });
  }
}

type LiveBooking = {
  id: string;
  reference: string;
  unitId: string;
  status: string;
  checkIn: string;
  checkOut: string;
};
type BlockRow = {
  id: string;
  unitId: string;
  blockType: string;
  startDate: string;
  endDate: string;
};

/**
 * Overlaps the database allows but staff must resolve:
 * - a confirmed/in-house stay and an external (iCal) block: a likely double booking on the OTA;
 * - an inquiry/pending booking and anything holding the same nights;
 * - a booking or block on nights switched off in daily availability.
 * Two holding items can never overlap (exclusion constraint), so they never appear here.
 */
export function findConflicts(
  live: LiveBooking[],
  blocks: BlockRow[],
  closed: { unitId: string; date: string }[],
) {
  type Item = {
    kind: 'booking' | 'block';
    id: string;
    label: string;
    unitId: string;
    start: string;
    end: string;
    holds: boolean;
    external: boolean;
  };
  const items: Item[] = [
    ...live.map((b) => ({
      kind: 'booking' as const,
      id: b.id,
      label: b.reference,
      unitId: b.unitId,
      start: b.checkIn,
      end: b.checkOut,
      holds: HOLDING.includes(b.status),
      external: false,
    })),
    ...blocks.map((b) => ({
      kind: 'block' as const,
      id: b.id,
      label: `${b.blockType} block`,
      unitId: b.unitId,
      start: b.startDate,
      end: b.endDate,
      holds: b.blockType !== 'external',
      external: b.blockType === 'external',
    })),
  ];
  const out: {
    type: 'overlap' | 'external_overlap' | 'closed_night';
    unitId: string;
    from: string;
    to: string;
    items: { kind: string; id: string; label: string }[];
    message: string;
  }[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if (a.unitId !== b.unitId || !(a.start < b.end && b.start < a.end)) continue;
      if (a.external && b.external) continue;
      if (a.holds && b.holds) continue; // impossible in practice: the database refuses it
      if ((a.external && b.kind === 'block') || (b.external && a.kind === 'block')) continue;
      const from = a.start > b.start ? a.start : b.start;
      const to = a.end < b.end ? a.end : b.end;
      const ext = a.external || b.external;
      out.push({
        type: ext ? 'external_overlap' : 'overlap',
        unitId: a.unitId,
        from,
        to,
        items: [a, b].map((x) => ({ kind: x.kind, id: x.id, label: x.label })),
        message: ext
          ? `${a.external ? b.label : a.label} overlaps a booking imported from an external calendar: possible double booking`
          : `${a.label} and ${b.label} overlap: only one can be confirmed`,
      });
    }
  }
  const closedByUnit = new Map<string, string[]>();
  for (const c of closed)
    closedByUnit.set(c.unitId, [...(closedByUnit.get(c.unitId) ?? []), c.date]);
  for (const it of items) {
    if (it.external) continue;
    const hit = (closedByUnit.get(it.unitId) ?? [])
      .filter((d) => it.start <= d && d < it.end)
      .sort();
    if (hit.length) {
      out.push({
        type: 'closed_night',
        unitId: it.unitId,
        from: hit[0]!,
        to: addDays(hit[hit.length - 1]!, 1),
        items: [{ kind: it.kind, id: it.id, label: it.label }],
        message: `${it.label} falls on nights the unit is closed`,
      });
    }
  }
  return out;
}
