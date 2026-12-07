import { randomInt } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../db/client.js';
import {
  bookingChannelRefs,
  bookingEvents,
  bookingFinancials,
  bookings,
  bookingTaxLines,
  guests,
  payments,
} from '../db/schema/index.js';
import { computeFinancials, paymentStatusFor, type Financials } from './financials.js';
import type { BookingStatus, GuestInput } from './schemas.js';

/**
 * Low-level booking writes shared by the API (BookingsService) and the demo seed, so demo
 * reservations go through exactly the same financial maths and history as real ones.
 * Callers run inside a transaction and are responsible for permissions.
 */

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I: easy to read out on a call

export function newReference(): string {
  let s = 'BK-';
  for (let i = 0; i < 6; i++) s += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
  return s;
}

/** A reference not used yet in this tenant (collisions are ~1 in a billion; still checked). */
export async function uniqueReference(tx: Transaction, tenantId: string): Promise<string> {
  for (;;) {
    const ref = newReference();
    const [hit] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(eq(bookings.tenantId, tenantId), eq(bookings.reference, ref)));
    if (!hit) return ref;
  }
}

export interface NewBooking {
  tenantId: string;
  actorUserId: string | null;
  reference: string;
  propertyId: string;
  unitId: string;
  currency: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  infants: number;
  guest: GuestInput;
  channelKey: string;
  channelAccountId?: string | null;
  externalBookingId?: string | null;
  status: BookingStatus;
  cancellationReason?: string | null;
  internalNotes?: string | null;
  financials: Financials;
  /** Event type for the history entry: created (API), imported (connector), seeded (demo). */
  origin: 'created' | 'imported' | 'seeded';
}

export async function insertBooking(tx: Transaction, b: NewBooking) {
  const [guest] = await tx
    .insert(guests)
    .values({
      tenantId: b.tenantId,
      fullName: b.guest.fullName,
      email: b.guest.email ?? null,
      phone: b.guest.phone ?? null,
      countryCode: b.guest.countryCode ?? null,
    })
    .returning({ id: guests.id });

  const now = sql`now()`;
  const [booking] = await tx
    .insert(bookings)
    .values({
      tenantId: b.tenantId,
      reference: b.reference,
      propertyId: b.propertyId,
      unitId: b.unitId,
      guestId: guest!.id,
      channelKey: b.channelKey,
      status: b.status,
      paymentStatus: 'unpaid',
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      adults: b.adults,
      children: b.children,
      infants: b.infants,
      currency: b.currency,
      confirmedAt: ['confirmed', 'checked_in', 'checked_out', 'no_show'].includes(b.status)
        ? now
        : null,
      cancelledAt: b.status === 'cancelled' ? now : null,
      cancellationReason: b.status === 'cancelled' ? (b.cancellationReason ?? null) : null,
      internalNotes: b.internalNotes ?? null,
      createdByUserId: b.actorUserId,
    })
    .returning();

  await writeFinancials(tx, b.tenantId, booking!.id, b.currency, b.financials, false);

  if (b.externalBookingId) {
    await tx.insert(bookingChannelRefs).values({
      tenantId: b.tenantId,
      bookingId: booking!.id,
      channelKey: b.channelKey,
      channelAccountId: b.channelAccountId ?? null,
      externalBookingId: b.externalBookingId,
    });
  }

  await addEvent(tx, b.tenantId, booking!.id, b.actorUserId, b.origin, {
    to: b.status,
    payload: {
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      unitId: b.unitId,
      channelKey: b.channelKey,
      grossAmount: b.financials.grossAmount,
    },
  });
  return booking!;
}

/** Insert or replace the financial breakdown and its tax lines. */
export async function writeFinancials(
  tx: Transaction,
  tenantId: string,
  bookingId: string,
  currency: string,
  f: Financials,
  replace: boolean,
) {
  const { taxLines, ...amounts } = f;
  if (replace) {
    await tx
      .update(bookingFinancials)
      .set({ ...amounts, updatedAt: new Date() })
      .where(
        and(eq(bookingFinancials.tenantId, tenantId), eq(bookingFinancials.bookingId, bookingId)),
      );
    await tx
      .delete(bookingTaxLines)
      .where(and(eq(bookingTaxLines.tenantId, tenantId), eq(bookingTaxLines.bookingId, bookingId)));
  } else {
    await tx.insert(bookingFinancials).values({ tenantId, bookingId, currency, ...amounts });
  }
  if (taxLines.length > 0) {
    await tx.insert(bookingTaxLines).values(taxLines.map((l) => ({ tenantId, bookingId, ...l })));
  }
}

export async function addEvent(
  tx: Transaction,
  tenantId: string,
  bookingId: string,
  actorUserId: string | null,
  eventType: string,
  e: { from?: BookingStatus | null; to?: BookingStatus | null; payload?: unknown } = {},
) {
  await tx.insert(bookingEvents).values({
    tenantId,
    bookingId,
    eventType,
    fromStatus: e.from ?? null,
    toStatus: e.to ?? null,
    payload: e.payload ?? null,
    actorUserId,
  });
}

/** Paid / refunded totals from succeeded payment records, and the resulting payment status. */
export async function refreshPaymentStatus(tx: Transaction, tenantId: string, bookingId: string) {
  const [row] = await tx
    .select({
      paid: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'payment'), 0)::numeric(14,2)::text`,
      refunded: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'refund'), 0)::numeric(14,2)::text`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, tenantId),
        eq(payments.bookingId, bookingId),
        eq(payments.status, 'succeeded'),
      ),
    );
  const [fin] = await tx
    .select({ gross: bookingFinancials.grossAmount })
    .from(bookingFinancials)
    .where(
      and(eq(bookingFinancials.tenantId, tenantId), eq(bookingFinancials.bookingId, bookingId)),
    );
  const status = paymentStatusFor(fin?.gross ?? '0.00', row!.paid, row!.refunded);
  await tx
    .update(bookings)
    .set({ paymentStatus: status })
    .where(and(eq(bookings.tenantId, tenantId), eq(bookings.id, bookingId)));
  return { paid: row!.paid, refunded: row!.refunded, status };
}

export { computeFinancials };
