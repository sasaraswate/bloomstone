import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  bookingChannelRefs,
  bookingEvents,
  bookingFinancials,
  bookings,
  bookingTaxLines,
  channels,
  guests,
  inventoryBlocks,
  inventoryClaims,
  payments,
  properties,
  tenants,
  units,
  users,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  addEvent,
  insertBooking,
  refreshPaymentStatus,
  uniqueReference,
  writeFinancials,
} from './booking-writer.js';
import { todayIn } from './dates.js';
import { insertDemoBookings } from './demo-bookings.js';
import {
  computeFinancials,
  FinancialError,
  prorate,
  times,
  type FinancialInput,
} from './financials.js';
import {
  nightsBetween,
  type BookingStatus,
  type CreateBookingInput,
  type FinancialsInput,
  type ListBookingsQuery,
  type PaymentInput,
  type StatusChangeInput,
  type UpdateBookingInput,
} from './schemas.js';

type Booking = typeof bookings.$inferSelect;

/** Statuses that hold the unit's nights (mirrors the app_sync_booking_claim trigger). */
export const CLAIMING: BookingStatus[] = ['confirmed', 'checked_in', 'checked_out'];
/** Statuses whose stay can no longer change. */
const CLOSED: BookingStatus[] = ['checked_out', 'cancelled', 'no_show'];

/** The booking lifecycle. Cancellation has its own endpoint because it needs a reason. */
export const TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  inquiry: ['pending', 'confirmed', 'cancelled'],
  pending: ['confirmed', 'cancelled'],
  confirmed: ['checked_in', 'no_show', 'cancelled'],
  checked_in: ['checked_out'],
  checked_out: [],
  cancelled: [],
  no_show: [],
};

/** Channels that never produce bookings entered by hand. */
const NOT_FOR_BOOKINGS: Record<string, string> = {
  ical: 'iCal is calendar-only: it creates calendar blocks, not bookings',
  mock: 'The mock connector is for development only',
};

const STATUS_LABEL: Record<BookingStatus, string> = {
  inquiry: 'an inquiry',
  pending: 'a pending booking',
  confirmed: 'a confirmed booking',
  checked_in: 'a checked-in booking',
  checked_out: 'a checked-out booking',
  cancelled: 'a cancelled booking',
  no_show: 'a no-show',
};

function pgCode(e: unknown): string | undefined {
  const c = (e as { cause?: { code?: unknown } })?.cause?.code ?? (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : undefined;
}
function pgConstraint(e: unknown): string | undefined {
  const c =
    (e as { cause?: { constraint?: unknown } })?.cause?.constraint ??
    (e as { constraint?: unknown })?.constraint;
  return typeof c === 'string' ? c : undefined;
}

/** Constraint violations → stable API errors (the pre-checks catch these first; races land here). */
function mapDbError(e: unknown): never {
  const code = pgCode(e);
  const constraint = pgConstraint(e);
  if (code === '23P01' && constraint === 'inventory_claims_no_overlap') {
    throw new ApiError(
      'CONFLICT',
      'These dates overlap another confirmed booking or a block on this unit',
      { field: 'checkIn', reason: 'overlap' },
    );
  }
  if (code === '23505' && constraint?.startsWith('booking_channel_refs_')) {
    throw new ApiError('CONFLICT', 'A booking with this external reference already exists', {
      field: 'externalBookingId',
      reason: 'duplicate_external',
    });
  }
  if (code === '23505' && constraint === 'bookings_tenant_reference_key') {
    throw new ApiError('CONFLICT', 'Please try again');
  }
  if (code === '23514') {
    throw new ApiError('VALIDATION_FAILED', 'The values break a business rule', { constraint });
  }
  throw e;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Stored rate fraction ("0.1200") → percent string ("12"). */
const fractionToPercent = (rate: string) => String(Number((Number(rate) * 100).toFixed(2)));

function financialError(e: unknown): never {
  if (e instanceof FinancialError) {
    throw new ApiError('VALIDATION_FAILED', e.message, [
      { path: `financials.${e.field}`, message: e.message },
    ]);
  }
  throw e;
}

@Injectable()
export class BookingsService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx)).catch(mapDbError);
  }

  // ------------------------------------------------------------------ helpers

  private async loadBooking(tx: Transaction, actor: Actor, id: string, lock = false) {
    const q = tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.tenantId, actor.tenantId), eq(bookings.id, id)));
    const [b] = lock ? await q.for('update') : await q;
    if (!b) throw new ApiError('NOT_FOUND', 'Booking not found');
    return b;
  }

  /** The unit (with its property) a booking may be placed in. */
  private async bookableUnit(tx: Transaction, actor: Actor, unitId: string, allowInactive = false) {
    const [row] = await tx
      .select({ unit: units, property: properties })
      .from(units)
      .innerJoin(
        properties,
        and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
      )
      .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, unitId)));
    if (!row) {
      throw new ApiError('VALIDATION_FAILED', 'Unit not found', [
        { path: 'unitId', message: 'Unit not found' },
      ]);
    }
    const usable =
      row.property.status === 'active' &&
      (row.unit.status === 'active' || (allowInactive && row.unit.status === 'inactive'));
    if (!usable) {
      throw new ApiError('VALIDATION_FAILED', 'This unit is not open for bookings', [
        { path: 'unitId', message: 'This unit is archived or inactive' },
      ]);
    }
    return row;
  }

  private checkCapacity(maxGuests: number, adults: number, children: number) {
    if (adults + children > maxGuests) {
      const msg = `This unit sleeps at most ${maxGuests} guests (infants not counted)`;
      throw new ApiError('VALIDATION_FAILED', msg, [{ path: 'adults', message: msg }]);
    }
  }

  private async checkChannel(tx: Transaction, key: string) {
    if (NOT_FOR_BOOKINGS[key]) {
      throw new ApiError('VALIDATION_FAILED', NOT_FOR_BOOKINGS[key], [
        { path: 'channelKey', message: NOT_FOR_BOOKINGS[key] },
      ]);
    }
    const [c] = await tx.select().from(channels).where(eq(channels.key, key));
    if (!c) {
      throw new ApiError('VALIDATION_FAILED', 'Unknown booking source', [
        { path: 'channelKey', message: 'Unknown booking source' },
      ]);
    }
  }

  /** Bookings and blocks already holding any of these nights on the unit. */
  private async overlapping(
    tx: Transaction,
    actor: Actor,
    unitId: string,
    checkIn: string,
    checkOut: string,
    excludeBookingId?: string,
  ) {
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
          eq(inventoryClaims.tenantId, actor.tenantId),
          eq(inventoryClaims.unitId, unitId),
          sql`${inventoryClaims.nights} && daterange(${checkIn}::date, ${checkOut}::date, '[)')`,
        ),
      );
    return rows.filter((r) => !excludeBookingId || r.bookingId !== excludeBookingId);
  }

  private async assertNoOverlap(
    tx: Transaction,
    actor: Actor,
    unitId: string,
    checkIn: string,
    checkOut: string,
    excludeBookingId?: string,
  ) {
    const hits = await this.overlapping(tx, actor, unitId, checkIn, checkOut, excludeBookingId);
    if (hits.length === 0) return;
    const what = hits
      .map((h) => (h.reference ? `booking ${h.reference}` : `a ${h.blockType ?? ''} block`))
      .join(', ');
    throw new ApiError('CONFLICT', `These dates overlap ${what} on this unit`, {
      field: 'checkIn',
      reason: 'overlap',
      conflicts: hits.map((h) => ({ reference: h.reference, blockType: h.blockType })),
    });
  }

  private async existingExternal(
    tx: Transaction,
    actor: Actor,
    channelKey: string,
    externalId: string,
    channelAccountId: string | null,
  ) {
    const [hit] = await tx
      .select({ bookingId: bookingChannelRefs.bookingId, reference: bookings.reference })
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
          eq(bookingChannelRefs.tenantId, actor.tenantId),
          eq(bookingChannelRefs.externalBookingId, externalId),
          channelAccountId
            ? eq(bookingChannelRefs.channelAccountId, channelAccountId)
            : and(
                eq(bookingChannelRefs.channelKey, channelKey),
                sql`${bookingChannelRefs.channelAccountId} is null`,
              ),
        ),
      );
    return hit;
  }

  private financialInput(f: FinancialsInput, roomDefault: string): FinancialInput {
    return {
      roomRevenue: f.roomRevenue ?? roomDefault,
      cleaningFee: f.cleaningFee ?? '0.00',
      extraFees: f.extraFees ?? '0.00',
      discountAmount: f.discountAmount ?? '0.00',
      taxAmount: f.taxAmount ?? '0.00',
      taxLines: f.taxLines ?? [],
      otaCommission: f.otaCommission ?? '0.00',
      paymentFees: f.paymentFees ?? '0.00',
    };
  }

  private audit(tx: Transaction, actor: Actor, action: string, b: Booking, extra: object = {}) {
    // Ids, dates and amounts only: guest names and contact details stay out of the audit log.
    return recordAudit(tx, actor, {
      action,
      entityType: 'booking',
      entityId: b.id,
      after: { reference: b.reference, ...extra },
    });
  }

  // ------------------------------------------------------------------ reading

  list(actor: Actor, q: ListBookingsQuery) {
    return this.run(actor, async (tx) => {
      const conds: SQL[] = [eq(bookings.tenantId, actor.tenantId)];
      if (q.status?.length) conds.push(inArray(bookings.status, q.status));
      if (q.propertyId) conds.push(eq(bookings.propertyId, q.propertyId));
      if (q.unitId) conds.push(eq(bookings.unitId, q.unitId));
      if (q.channel) conds.push(eq(bookings.channelKey, q.channel));
      if (q.from) conds.push(gt(bookings.checkOut, q.from));
      if (q.to) conds.push(lt(bookings.checkIn, q.to));
      if (q.q) {
        const like = `%${escapeLike(q.q)}%`;
        conds.push(
          or(
            ilike(bookings.reference, like),
            ilike(guests.fullName, like),
            ilike(guests.email, like),
            ilike(guests.phone, like),
            exists(
              tx
                .select({ one: sql`1` })
                .from(bookingChannelRefs)
                .where(
                  and(
                    eq(bookingChannelRefs.tenantId, bookings.tenantId),
                    eq(bookingChannelRefs.bookingId, bookings.id),
                    ilike(bookingChannelRefs.externalBookingId, like),
                  ),
                ),
            ),
          )!,
        );
      }
      const where = and(...conds);
      const base = tx
        .select({
          id: bookings.id,
          reference: bookings.reference,
          status: bookings.status,
          paymentStatus: bookings.paymentStatus,
          checkIn: bookings.checkIn,
          checkOut: bookings.checkOut,
          nights: bookings.nights,
          adults: bookings.adults,
          children: bookings.children,
          infants: bookings.infants,
          currency: bookings.currency,
          channelKey: bookings.channelKey,
          channelName: channels.name,
          guestName: guests.fullName,
          propertyId: properties.id,
          propertyName: properties.name,
          unitId: units.id,
          unitCode: units.code,
          unitName: units.name,
          grossAmount: bookingFinancials.grossAmount,
          netAmount: bookingFinancials.netAmount,
          createdAt: bookings.createdAt,
        })
        .from(bookings)
        .innerJoin(channels, eq(channels.key, bookings.channelKey))
        .innerJoin(
          properties,
          and(eq(properties.tenantId, bookings.tenantId), eq(properties.id, bookings.propertyId)),
        )
        .innerJoin(units, and(eq(units.tenantId, bookings.tenantId), eq(units.id, bookings.unitId)))
        .leftJoin(
          guests,
          and(eq(guests.tenantId, bookings.tenantId), eq(guests.id, bookings.guestId)),
        )
        .leftJoin(
          bookingFinancials,
          and(
            eq(bookingFinancials.tenantId, bookings.tenantId),
            eq(bookingFinancials.bookingId, bookings.id),
          ),
        );
      const [{ total }] = (await tx
        .select({ total: count() })
        .from(bookings)
        .leftJoin(
          guests,
          and(eq(guests.tenantId, bookings.tenantId), eq(guests.id, bookings.guestId)),
        )
        .where(where)) as [{ total: number }];
      const order =
        q.sort === '-created'
          ? [desc(bookings.createdAt), desc(bookings.id)]
          : q.sort === '-check_in'
            ? [desc(bookings.checkIn), desc(bookings.reference)]
            : [asc(bookings.checkIn), asc(bookings.reference)];
      const items = await base
        .where(where)
        .orderBy(...order)
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);
      return { items, total, page: q.page, pageSize: q.pageSize };
    });
  }

  get(actor: Actor, id: string) {
    return this.run(actor, (tx) => this.view(tx, actor, id));
  }

  private async view(tx: Transaction, actor: Actor, id: string) {
    const b = await this.loadBooking(tx, actor, id);
    const [[place], [guest], [channel], [fin], taxLines, refs, pay, events, conflicts] =
      await Promise.all([
        tx
          .select({ property: properties, unit: units })
          .from(units)
          .innerJoin(
            properties,
            and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
          )
          .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, b.unitId))),
        b.guestId
          ? tx
              .select()
              .from(guests)
              .where(and(eq(guests.tenantId, actor.tenantId), eq(guests.id, b.guestId)))
          : Promise.resolve([undefined]),
        tx.select().from(channels).where(eq(channels.key, b.channelKey)),
        tx
          .select()
          .from(bookingFinancials)
          .where(
            and(
              eq(bookingFinancials.tenantId, actor.tenantId),
              eq(bookingFinancials.bookingId, id),
            ),
          ),
        tx
          .select()
          .from(bookingTaxLines)
          .where(
            and(eq(bookingTaxLines.tenantId, actor.tenantId), eq(bookingTaxLines.bookingId, id)),
          )
          .orderBy(asc(bookingTaxLines.createdAt), asc(bookingTaxLines.name)),
        tx
          .select()
          .from(bookingChannelRefs)
          .where(
            and(
              eq(bookingChannelRefs.tenantId, actor.tenantId),
              eq(bookingChannelRefs.bookingId, id),
            ),
          ),
        tx
          .select()
          .from(payments)
          .where(and(eq(payments.tenantId, actor.tenantId), eq(payments.bookingId, id)))
          .orderBy(asc(payments.paidAt), asc(payments.createdAt)),
        tx
          .select({
            id: bookingEvents.id,
            eventType: bookingEvents.eventType,
            fromStatus: bookingEvents.fromStatus,
            toStatus: bookingEvents.toStatus,
            payload: bookingEvents.payload,
            occurredAt: bookingEvents.occurredAt,
            actorName: users.displayName,
          })
          .from(bookingEvents)
          .leftJoin(users, eq(users.id, bookingEvents.actorUserId))
          .where(and(eq(bookingEvents.tenantId, actor.tenantId), eq(bookingEvents.bookingId, id)))
          .orderBy(desc(bookingEvents.occurredAt), desc(bookingEvents.id)),
        // Other live bookings on the same unit and nights (pending/inquiry included: they do
        // not hold inventory yet, but staff should see them before confirming).
        tx
          .select({
            id: bookings.id,
            reference: bookings.reference,
            status: bookings.status,
            checkIn: bookings.checkIn,
            checkOut: bookings.checkOut,
          })
          .from(bookings)
          .where(
            and(
              eq(bookings.tenantId, actor.tenantId),
              eq(bookings.unitId, b.unitId),
              sql`${bookings.id} <> ${b.id}`,
              inArray(bookings.status, ['inquiry', 'pending', 'confirmed', 'checked_in']),
              lt(bookings.checkIn, b.checkOut),
              gt(bookings.checkOut, b.checkIn),
            ),
          ),
      ]);
    const sum = (kind: 'payment' | 'refund') =>
      pay
        .filter((p) => p.kind === kind && p.status === 'succeeded')
        .reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0);
    const paidPaise = sum('payment') - sum('refund');
    const grossPaise = Math.round(Number(fin?.grossAmount ?? 0) * 100);
    const money = (paise: number) => (paise / 100).toFixed(2);
    const today = todayIn(place!.property.timeZone);
    return {
      ...b,
      property: {
        id: place!.property.id,
        name: place!.property.name,
        code: place!.property.code,
        timeZone: place!.property.timeZone,
        checkInTime: place!.property.checkInTime.slice(0, 5),
        checkOutTime: place!.property.checkOutTime.slice(0, 5),
      },
      unit: {
        id: place!.unit.id,
        code: place!.unit.code,
        name: place!.unit.name,
        maxGuests: place!.unit.maxGuests,
        baseRate: place!.unit.baseRate,
      },
      guest: guest
        ? {
            id: guest.id,
            fullName: guest.fullName,
            email: guest.email,
            phone: guest.phone,
            countryCode: guest.countryCode,
          }
        : null,
      channel: { key: channel!.key, name: channel!.name, kind: channel!.kind },
      externalRefs: refs.map((r) => ({
        channelKey: r.channelKey,
        channelAccountId: r.channelAccountId,
        externalBookingId: r.externalBookingId,
        externalStatus: r.externalStatus,
      })),
      externalBookingId:
        refs.find((r) => r.channelKey === b.channelKey && !r.channelAccountId)?.externalBookingId ??
        refs[0]?.externalBookingId ??
        null,
      financials: fin
        ? {
            roomRevenue: fin.roomRevenue,
            cleaningFee: fin.cleaningFee,
            extraFees: fin.extraFees,
            discountAmount: fin.discountAmount,
            taxAmount: fin.taxAmount,
            grossAmount: fin.grossAmount,
            otaCommission: fin.otaCommission,
            paymentFees: fin.paymentFees,
            netAmount: fin.netAmount,
            taxLines: taxLines.map((t) => ({
              name: t.name,
              rate: t.rate,
              ratePercent: fractionToPercent(t.rate),
              taxableAmount: t.taxableAmount,
              amount: t.amount,
            })),
          }
        : null,
      payments: pay.map((p) => ({
        id: p.id,
        kind: p.kind,
        method: p.method,
        status: p.status,
        amount: p.amount,
        currency: p.currency,
        paidAt: p.paidAt,
        reference: p.reference,
        notes: p.notes,
      })),
      balance: {
        paid: money(paidPaise),
        due: money(Math.max(grossPaise - paidPaise, 0)),
        overpaid: money(Math.max(paidPaise - grossPaise, 0)),
      },
      events,
      conflicts,
      today,
      allowedTransitions: TRANSITIONS[b.status],
      stayEditable: !CLOSED.includes(b.status),
    };
  }

  /** Today's arrivals, departures and in-house stays, in the workspace's time zone. */
  summary(actor: Actor) {
    return this.run(actor, async (tx) => {
      const [t] = await tx
        .select({ tz: tenants.defaultTimeZone })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId));
      const today = todayIn(t?.tz ?? 'Asia/Kolkata');
      const {
        rows: [row],
      } = await tx.execute<{
        arrivals: number;
        departures: number;
        in_house: number;
        upcoming: number;
        pending: number;
      }>(sql`
        select
          count(*) filter (where check_in = ${today}::date and status in ('confirmed','checked_in'))::int as arrivals,
          count(*) filter (where check_out = ${today}::date and status in ('confirmed','checked_in','checked_out'))::int as departures,
          count(*) filter (where status = 'checked_in')::int as in_house,
          count(*) filter (where check_in > ${today}::date and check_in <= ${today}::date + 30 and status = 'confirmed')::int as upcoming,
          count(*) filter (where status in ('inquiry','pending') and check_out > ${today}::date)::int as pending
        from bookings where tenant_id = ${actor.tenantId}`);
      return {
        today,
        arrivals: row!.arrivals,
        departures: row!.departures,
        inHouse: row!.in_house,
        upcoming30Days: row!.upcoming,
        awaitingConfirmation: row!.pending,
      };
    });
  }

  /** Sources a booking can be entered under (OTA bookings typed in from the extranet included). */
  channels() {
    return this.db
      .select({ key: channels.key, name: channels.name, kind: channels.kind })
      .from(channels)
      .where(sql`${channels.key} not in ('ical','mock')`)
      .orderBy(asc(channels.sortOrder), asc(channels.name));
  }

  // ------------------------------------------------------------------ writing

  create(actor: Actor, input: CreateBookingInput) {
    return this.run(actor, async (tx) => {
      const { unit, property } = await this.bookableUnit(tx, actor, input.unitId);
      this.checkCapacity(unit.maxGuests, input.adults, input.children);
      await this.checkChannel(tx, input.channelKey);
      if (input.externalBookingId) {
        const dup = await this.existingExternal(
          tx,
          actor,
          input.channelKey,
          input.externalBookingId,
          null,
        );
        if (dup) {
          throw new ApiError(
            'CONFLICT',
            `Booking ${dup.reference} already has this ${input.channelKey} reference`,
            {
              field: 'externalBookingId',
              reason: 'duplicate_external',
              bookingId: dup.bookingId,
              reference: dup.reference,
            },
          );
        }
      }
      if (CLAIMING.includes(input.status)) {
        await this.assertNoOverlap(tx, actor, unit.id, input.checkIn, input.checkOut);
      }
      const nights = nightsBetween(input.checkIn, input.checkOut);
      let financials;
      try {
        financials = computeFinancials(
          this.financialInput(input.financials, times(unit.baseRate, nights)),
        );
      } catch (e) {
        financialError(e);
      }
      const booking = await insertBooking(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.actorUserId,
        reference: await uniqueReference(tx, actor.tenantId),
        propertyId: property.id,
        unitId: unit.id,
        currency: property.currency,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        adults: input.adults,
        children: input.children,
        infants: input.infants,
        guest: input.guest,
        channelKey: input.channelKey,
        externalBookingId: input.externalBookingId,
        status: input.status,
        internalNotes: input.internalNotes,
        financials: financials!,
        origin: 'created',
      });
      await this.audit(tx, actor, 'booking.created', booking, {
        status: booking.status,
        unitId: booking.unitId,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        channelKey: booking.channelKey,
        grossAmount: financials!.grossAmount,
      });
      return this.view(tx, actor, booking.id);
    });
  }

  /**
   * Import a booking from an external source (future connectors). Idempotent: the same
   * provider + account + external id returns the existing booking instead of a duplicate.
   * No OTA is connected yet (playbook Prompt 6); this is the single entry point they will use.
   */
  importExternal(
    actor: Actor,
    input: CreateBookingInput & { externalBookingId: string; channelAccountId?: string | null },
  ) {
    return this.run(actor, async (tx) => {
      const account = input.channelAccountId ?? null;
      const dup = await this.existingExternal(
        tx,
        actor,
        input.channelKey,
        input.externalBookingId,
        account,
      );
      if (dup) return { created: false, booking: await this.view(tx, actor, dup.bookingId) };
      const { unit, property } = await this.bookableUnit(tx, actor, input.unitId, true);
      await this.checkChannel(tx, input.channelKey);
      const nights = nightsBetween(input.checkIn, input.checkOut);
      let financials;
      try {
        financials = computeFinancials(
          this.financialInput(input.financials, times(unit.baseRate, nights)),
        );
      } catch (e) {
        financialError(e);
      }
      if (CLAIMING.includes(input.status)) {
        await this.assertNoOverlap(tx, actor, unit.id, input.checkIn, input.checkOut);
      }
      const booking = await insertBooking(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.actorUserId,
        reference: await uniqueReference(tx, actor.tenantId),
        propertyId: property.id,
        unitId: unit.id,
        currency: property.currency,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        adults: input.adults,
        children: input.children,
        infants: input.infants,
        guest: input.guest,
        channelKey: input.channelKey,
        channelAccountId: account,
        externalBookingId: input.externalBookingId,
        status: input.status,
        internalNotes: input.internalNotes,
        financials: financials!,
        origin: 'imported',
      });
      await this.audit(tx, actor, 'booking.imported', booking, {
        channelKey: booking.channelKey,
        channelAccountId: account,
        externalBookingId: input.externalBookingId,
      });
      return { created: true, booking: await this.view(tx, actor, booking.id) };
    });
  }

  update(actor: Actor, id: string, input: UpdateBookingInput) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBooking(tx, actor, id, true);
      const stayFields = [
        'unitId',
        'checkIn',
        'checkOut',
        'adults',
        'children',
        'infants',
        'channelKey',
        'externalBookingId',
      ] as const;
      const touchesStay = stayFields.some((k) => input[k] !== undefined);
      if (touchesStay && CLOSED.includes(b.status)) {
        throw new ApiError(
          'CONFLICT',
          `The stay of ${STATUS_LABEL[b.status]} cannot be changed; only notes, guest details and amounts`,
        );
      }
      if (b.status === 'checked_in') {
        if (input.unitId !== undefined && input.unitId !== b.unitId) {
          throw new ApiError('CONFLICT', 'The guest is checked in: the unit cannot be changed');
        }
        if (input.checkIn !== undefined && input.checkIn !== b.checkIn) {
          throw new ApiError(
            'CONFLICT',
            'The guest is checked in: the check-in date cannot be changed',
          );
        }
      }

      const next = {
        unitId: input.unitId ?? b.unitId,
        checkIn: input.checkIn ?? b.checkIn,
        checkOut: input.checkOut ?? b.checkOut,
        adults: input.adults ?? b.adults,
        children: input.children ?? b.children,
        infants: input.infants ?? b.infants,
        channelKey: input.channelKey ?? b.channelKey,
      };
      if (next.checkOut <= next.checkIn) {
        throw new ApiError('VALIDATION_FAILED', 'Check-out must be after check-in', [
          { path: 'checkOut', message: 'Check-out must be after check-in' },
        ]);
      }
      const unitChanged = next.unitId !== b.unitId;
      const datesChanged = next.checkIn !== b.checkIn || next.checkOut !== b.checkOut;
      const place = await this.bookableUnit(tx, actor, next.unitId, !unitChanged);
      if (unitChanged && place.property.currency !== b.currency) {
        throw new ApiError('VALIDATION_FAILED', 'The new unit is priced in a different currency', [
          { path: 'unitId', message: 'Choose a unit in a property with the same currency' },
        ]);
      }
      if (unitChanged || input.adults !== undefined || input.children !== undefined) {
        this.checkCapacity(place.unit.maxGuests, next.adults, next.children);
      }
      if (input.channelKey !== undefined) await this.checkChannel(tx, next.channelKey);
      if ((unitChanged || datesChanged) && CLAIMING.includes(b.status)) {
        await this.assertNoOverlap(tx, actor, next.unitId, next.checkIn, next.checkOut, b.id);
      }

      // External reference: one manual (account-less) reference per booking, for its channel.
      let externalChanged = false;
      if (input.externalBookingId !== undefined || input.channelKey !== undefined) {
        const [current] = await tx
          .select()
          .from(bookingChannelRefs)
          .where(
            and(
              eq(bookingChannelRefs.tenantId, actor.tenantId),
              eq(bookingChannelRefs.bookingId, b.id),
              sql`${bookingChannelRefs.channelAccountId} is null`,
            ),
          );
        const externalId =
          input.externalBookingId !== undefined
            ? input.externalBookingId
            : (current?.externalBookingId ?? null);
        if (externalId) {
          const dup = await this.existingExternal(tx, actor, next.channelKey, externalId, null);
          if (dup && dup.bookingId !== b.id) {
            throw new ApiError(
              'CONFLICT',
              `Booking ${dup.reference} already has this ${next.channelKey} reference`,
              {
                field: 'externalBookingId',
                reason: 'duplicate_external',
                bookingId: dup.bookingId,
                reference: dup.reference,
              },
            );
          }
        }
        externalChanged =
          (current?.externalBookingId ?? null) !== externalId ||
          (externalId !== null && current?.channelKey !== next.channelKey);
        if (externalChanged && current)
          await tx.delete(bookingChannelRefs).where(eq(bookingChannelRefs.id, current.id));
        if (externalChanged && externalId) {
          await tx.insert(bookingChannelRefs).values({
            tenantId: actor.tenantId,
            bookingId: b.id,
            channelKey: next.channelKey,
            externalBookingId: externalId,
          });
        }
      }

      // Guest details (only names of changed fields go into history: no personal data).
      const guestChanged: string[] = [];
      if (input.guest && Object.keys(input.guest).length > 0) {
        if (b.guestId) {
          const [g] = await tx
            .select()
            .from(guests)
            .where(and(eq(guests.tenantId, actor.tenantId), eq(guests.id, b.guestId)));
          for (const [k, v] of Object.entries(input.guest)) {
            if (v !== undefined && (g as Record<string, unknown>)[k] !== v) guestChanged.push(k);
          }
          if (guestChanged.length) {
            await tx
              .update(guests)
              .set(input.guest)
              .where(and(eq(guests.tenantId, actor.tenantId), eq(guests.id, b.guestId)));
          }
        } else if (input.guest.fullName) {
          const [g] = await tx
            .insert(guests)
            .values({
              tenantId: actor.tenantId,
              fullName: input.guest.fullName,
              email: input.guest.email ?? null,
              phone: input.guest.phone ?? null,
              countryCode: input.guest.countryCode ?? null,
            })
            .returning({ id: guests.id });
          await tx.update(bookings).set({ guestId: g!.id }).where(eq(bookings.id, b.id));
          guestChanged.push('fullName');
        }
      }

      // Money: recompute everything from the parts; re-price room revenue for a new length of
      // stay unless a new amount was given.
      const [fin] = await tx
        .select()
        .from(bookingFinancials)
        .where(
          and(
            eq(bookingFinancials.tenantId, actor.tenantId),
            eq(bookingFinancials.bookingId, b.id),
          ),
        );
      const oldLines = await tx
        .select()
        .from(bookingTaxLines)
        .where(
          and(eq(bookingTaxLines.tenantId, actor.tenantId), eq(bookingTaxLines.bookingId, b.id)),
        );
      const oldNights = nightsBetween(b.checkIn, b.checkOut);
      const newNights = nightsBetween(next.checkIn, next.checkOut);
      const f = input.financials ?? {};
      const before = fin ?? null;
      let financialsChanged = false;
      if (input.financials || newNights !== oldNights) {
        const room =
          f.roomRevenue ??
          (newNights !== oldNights && before
            ? prorate(before.roomRevenue, oldNights, newNights)
            : (before?.roomRevenue ?? '0.00'));
        let computed;
        try {
          computed = computeFinancials({
            roomRevenue: room,
            cleaningFee: f.cleaningFee ?? before?.cleaningFee ?? '0.00',
            extraFees: f.extraFees ?? before?.extraFees ?? '0.00',
            discountAmount: f.discountAmount ?? before?.discountAmount ?? '0.00',
            taxAmount: f.taxAmount ?? before?.taxAmount ?? '0.00',
            taxLines:
              f.taxLines ??
              (f.taxAmount !== undefined
                ? []
                : oldLines.map((l) => ({ name: l.name, ratePercent: fractionToPercent(l.rate) }))),
            otaCommission: f.otaCommission ?? before?.otaCommission ?? '0.00',
            paymentFees: f.paymentFees ?? before?.paymentFees ?? '0.00',
          });
        } catch (e) {
          financialError(e);
        }
        const { taxLines: _t, ...amounts } = computed!;
        financialsChanged =
          !before ||
          Object.entries(amounts).some(([k, v]) => (before as Record<string, unknown>)[k] !== v) ||
          JSON.stringify(oldLines.map((l) => [l.name, l.rate])) !==
            JSON.stringify(computed!.taxLines.map((l) => [l.name, l.rate]));
        if (financialsChanged) {
          await writeFinancials(tx, actor.tenantId, b.id, b.currency, computed!, !!before);
          await addEvent(tx, actor.tenantId, b.id, actor.actorUserId, 'financials_updated', {
            payload: {
              before: before && { grossAmount: before.grossAmount, netAmount: before.netAmount },
              after: { grossAmount: computed!.grossAmount, netAmount: computed!.netAmount },
            },
          });
        }
      }

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of [
        'unitId',
        'checkIn',
        'checkOut',
        'adults',
        'children',
        'infants',
        'channelKey',
      ] as const) {
        if (next[k] !== b[k]) changes[k] = { from: b[k], to: next[k] };
      }
      const notesChanged =
        input.internalNotes !== undefined && input.internalNotes !== b.internalNotes;
      if (Object.keys(changes).length || notesChanged) {
        await tx
          .update(bookings)
          .set({
            ...next,
            propertyId: place.property.id,
            ...(input.internalNotes !== undefined ? { internalNotes: input.internalNotes } : {}),
          })
          .where(and(eq(bookings.tenantId, actor.tenantId), eq(bookings.id, b.id)));
      }
      if (Object.keys(changes).length || notesChanged || guestChanged.length || externalChanged) {
        await addEvent(tx, actor.tenantId, b.id, actor.actorUserId, 'updated', {
          payload: {
            changes,
            ...(notesChanged ? { notesChanged: true } : {}),
            ...(guestChanged.length ? { guestFieldsChanged: guestChanged } : {}),
            ...(externalChanged ? { externalReferenceChanged: true } : {}),
          },
        });
      }
      if (financialsChanged) await refreshPaymentStatus(tx, actor.tenantId, b.id);
      const anything =
        Object.keys(changes).length > 0 ||
        notesChanged ||
        guestChanged.length > 0 ||
        externalChanged ||
        financialsChanged;
      if (anything) {
        const after = await this.loadBooking(tx, actor, b.id);
        await this.audit(tx, actor, 'booking.updated', after, {
          changes,
          guestFieldsChanged: guestChanged,
          notesChanged,
          financialsChanged,
          externalReferenceChanged: externalChanged,
        });
      }
      return this.view(tx, actor, b.id);
    });
  }

  changeStatus(actor: Actor, id: string, input: StatusChangeInput) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBooking(tx, actor, id, true);
      const to = input.status;
      if (!TRANSITIONS[b.status].includes(to)) {
        throw new ApiError(
          'CONFLICT',
          `${STATUS_LABEL[b.status]} cannot be marked ${to.replace('_', ' ')}`.replace(/^./, (c) =>
            c.toUpperCase(),
          ),
          {
            reason: 'invalid_transition',
            allowed: TRANSITIONS[b.status],
          },
        );
      }
      const [prop] = await tx
        .select({ tz: properties.timeZone })
        .from(properties)
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, b.propertyId)));
      const today = todayIn(prop!.tz);
      if (to === 'checked_in' && (today < b.checkIn || today >= b.checkOut)) {
        throw new ApiError(
          'CONFLICT',
          `Check-in is possible from ${b.checkIn} until the day before check-out`,
          { reason: 'wrong_day' },
        );
      }
      if (to === 'no_show' && today < b.checkIn) {
        throw new ApiError(
          'CONFLICT',
          'A booking can be marked as a no-show only from its check-in date',
          { reason: 'wrong_day' },
        );
      }
      if (CLAIMING.includes(to) && !CLAIMING.includes(b.status)) {
        await this.assertNoOverlap(tx, actor, b.unitId, b.checkIn, b.checkOut, b.id);
      }
      const [after] = await tx
        .update(bookings)
        .set({
          status: to,
          ...(to === 'confirmed' && !b.confirmedAt ? { confirmedAt: new Date() } : {}),
        })
        .where(and(eq(bookings.tenantId, actor.tenantId), eq(bookings.id, b.id)))
        .returning();
      await addEvent(tx, actor.tenantId, b.id, actor.actorUserId, 'status_changed', {
        from: b.status,
        to,
        payload: input.note ? { note: input.note } : null,
      });
      await this.audit(tx, actor, 'booking.status_changed', after!, { from: b.status, to });
      return this.view(tx, actor, b.id);
    });
  }

  cancel(actor: Actor, id: string, reason: string) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBooking(tx, actor, id, true);
      if (!TRANSITIONS[b.status].includes('cancelled')) {
        throw new ApiError(
          'CONFLICT',
          `${STATUS_LABEL[b.status]} cannot be cancelled`.replace(/^./, (c) => c.toUpperCase()),
          {
            reason: 'invalid_transition',
          },
        );
      }
      const [after] = await tx
        .update(bookings)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancellationReason: reason })
        .where(and(eq(bookings.tenantId, actor.tenantId), eq(bookings.id, b.id)))
        .returning();
      await addEvent(tx, actor.tenantId, b.id, actor.actorUserId, 'cancelled', {
        from: b.status,
        to: 'cancelled',
        payload: { reason },
      });
      await this.audit(tx, actor, 'booking.cancelled', after!, { from: b.status, reason });
      return this.view(tx, actor, b.id);
    });
  }

  addPayment(actor: Actor, id: string, input: PaymentInput) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBooking(tx, actor, id, true);
      if (input.kind === 'refund') {
        const { paid, refunded } = await refreshPaymentStatus(tx, actor.tenantId, b.id);
        const available = Math.round(Number(paid) * 100) - Math.round(Number(refunded) * 100);
        if (Math.round(Number(input.amount) * 100) > available) {
          const msg = `A refund cannot be more than the ${b.currency} ${(available / 100).toFixed(2)} received`;
          throw new ApiError('VALIDATION_FAILED', msg, [{ path: 'amount', message: msg }]);
        }
      }
      const [p] = await tx
        .insert(payments)
        .values({
          tenantId: actor.tenantId,
          bookingId: b.id,
          kind: input.kind,
          method: input.method,
          status: 'succeeded',
          amount: input.amount,
          currency: b.currency,
          paidAt: input.paidAt ? new Date(input.paidAt) : new Date(),
          reference: input.reference ?? null,
          notes: input.notes ?? null,
        })
        .returning();
      const { status } = await refreshPaymentStatus(tx, actor.tenantId, b.id);
      await addEvent(
        tx,
        actor.tenantId,
        b.id,
        actor.actorUserId,
        input.kind === 'refund' ? 'refund_recorded' : 'payment_recorded',
        {
          payload: {
            paymentId: p!.id,
            amount: p!.amount,
            method: p!.method,
            paymentStatus: status,
          },
        },
      );
      await recordAudit(tx, actor, {
        action: `payment.${input.kind === 'refund' ? 'refund_recorded' : 'recorded'}`,
        entityType: 'payment',
        entityId: p!.id,
        after: {
          bookingId: b.id,
          reference: b.reference,
          amount: p!.amount,
          method: p!.method,
          kind: p!.kind,
        },
      });
      return this.view(tx, actor, b.id);
    });
  }

  removePayment(actor: Actor, id: string, paymentId: string) {
    return this.run(actor, async (tx) => {
      const b = await this.loadBooking(tx, actor, id, true);
      const [p] = await tx
        .delete(payments)
        .where(
          and(
            eq(payments.tenantId, actor.tenantId),
            eq(payments.bookingId, b.id),
            eq(payments.id, paymentId),
          ),
        )
        .returning();
      if (!p) throw new ApiError('NOT_FOUND', 'Payment not found');
      const { status } = await refreshPaymentStatus(tx, actor.tenantId, b.id);
      await addEvent(tx, actor.tenantId, b.id, actor.actorUserId, 'payment_removed', {
        payload: { paymentId: p.id, amount: p.amount, kind: p.kind, paymentStatus: status },
      });
      await recordAudit(tx, actor, {
        action: 'payment.removed',
        entityType: 'payment',
        entityId: p.id,
        before: {
          bookingId: b.id,
          reference: b.reference,
          amount: p.amount,
          method: p.method,
          kind: p.kind,
        },
      });
      return this.view(tx, actor, b.id);
    });
  }

  /** Demo reservations on the sample units (Settings-free way to try the product). */
  loadSample(actor: Actor) {
    return this.run(actor, async (tx) => {
      const r = await insertDemoBookings(tx, actor.tenantId, actor.actorUserId);
      if (r.created.length) {
        await recordAudit(tx, actor, {
          action: 'booking.sample_loaded',
          entityType: 'tenant',
          entityId: actor.tenantId,
          after: { created: r.created.length },
        });
      }
      return r;
    });
  }
}
