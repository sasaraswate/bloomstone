import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import type { Transaction } from '../db/client.js';
import {
  bookings,
  dailyAvailability,
  inventoryBlocks,
  inventoryClaims,
} from '../db/schema/index.js';

/**
 * Inventory rules shared by bookings, blocks and the calendar. Date semantics (see
 * docs/CALENDAR.md): stays and blocks cover the NIGHTS [start, end). The end date is the
 * departure (or release) day and is not occupied, so one stay can end on the day the next
 * one starts.
 *
 * The database is the final judge: `inventory_claims` has an exclusion constraint
 * (unit_id =, nights &&) maintained by triggers, so two overlapping holds can never commit,
 * even from concurrent requests. The checks here run first only to give a clear message.
 */

export interface Hold {
  bookingId: string | null;
  blockId: string | null;
  reference: string | null;
  blockType: string | null;
}

/** Bookings and blocks already holding any night of [from, to) on the unit. */
export async function findHolds(
  tx: Transaction,
  tenantId: string,
  unitId: string,
  from: string,
  to: string,
  exclude: { bookingId?: string; blockId?: string } = {},
): Promise<Hold[]> {
  const rows = await tx
    .select({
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
        eq(inventoryClaims.tenantId, tenantId),
        eq(inventoryClaims.unitId, unitId),
        sql`${inventoryClaims.nights} && daterange(${from}::date, ${to}::date, '[)')`,
      ),
    );
  return rows.filter(
    (r) =>
      !(exclude.bookingId && r.bookingId === exclude.bookingId) &&
      !(exclude.blockId && r.blockId === exclude.blockId),
  );
}

/** Nights in [from, to) the unit is switched off (daily_availability.is_open = false). */
export async function closedNights(
  tx: Transaction,
  tenantId: string,
  unitId: string,
  from: string,
  to: string,
): Promise<string[]> {
  const rows = await tx
    .select({ date: dailyAvailability.date })
    .from(dailyAvailability)
    .where(
      and(
        eq(dailyAvailability.tenantId, tenantId),
        eq(dailyAvailability.unitId, unitId),
        eq(dailyAvailability.isOpen, false),
        gte(dailyAvailability.date, from),
        lt(dailyAvailability.date, to),
      ),
    )
    .orderBy(asc(dailyAvailability.date));
  return rows.map((r) => r.date);
}

const describe = (h: Hold) =>
  h.reference
    ? `booking ${h.reference}`
    : `a${h.blockType === 'owner' ? 'n owner' : ` ${h.blockType ?? ''}`} block`;

/**
 * Refuse (409) when any night of [from, to) is already held, or switched off when
 * `checkClosed` is set. The caller's transaction then inserts; the exclusion constraint
 * catches anything that slipped in concurrently.
 */
export async function assertFree(
  tx: Transaction,
  tenantId: string,
  unitId: string,
  from: string,
  to: string,
  opts: { excludeBookingId?: string; excludeBlockId?: string; checkClosed?: boolean } = {},
) {
  const holds = await findHolds(tx, tenantId, unitId, from, to, {
    bookingId: opts.excludeBookingId,
    blockId: opts.excludeBlockId,
  });
  if (holds.length) {
    throw new ApiError(
      'CONFLICT',
      `These dates overlap ${holds.map(describe).join(', ')} on this unit`,
      {
        field: 'checkIn',
        reason: 'overlap',
        conflicts: holds.map((h) => ({
          bookingId: h.bookingId,
          blockId: h.blockId,
          reference: h.reference,
          blockType: h.blockType,
        })),
      },
    );
  }
  if (opts.checkClosed) {
    const closed = await closedNights(tx, tenantId, unitId, from, to);
    if (closed.length) {
      throw new ApiError(
        'CONFLICT',
        `The unit is closed for bookings on ${closed.slice(0, 5).join(', ')}${closed.length > 5 ? '…' : ''}`,
        { field: 'checkIn', reason: 'closed', dates: closed },
      );
    }
  }
}

/** Translate the exclusion-constraint error (a concurrent overlapping hold) into a 409. */
export function isOverlapViolation(e: unknown): boolean {
  const err =
    (e as { cause?: { code?: unknown; constraint?: unknown } })?.cause ??
    (e as { code?: unknown; constraint?: unknown });
  return err?.code === '23P01' && err?.constraint === 'inventory_claims_no_overlap';
}
