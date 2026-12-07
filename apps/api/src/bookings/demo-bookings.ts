import { and, eq, inArray } from 'drizzle-orm';
import { toScaled } from '../common/decimal.js';
import type { Transaction } from '../db/client.js';
import { bookings, channels, payments, properties, units } from '../db/schema/index.js';
import { DEMO_BOOKING_SEED } from '../db/seed-data.js';
import { insertBooking, refreshPaymentStatus } from './booking-writer.js';
import { computeFinancials, times } from './financials.js';
import { todayIn } from './dates.js';

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** share% of an amount, rounded to the paisa. */
const share = (amount: string, percent: number) => {
  const p = (toScaled(amount, 2) * BigInt(Math.round(percent * 100)) + 5_000n) / 10_000n;
  const s = p.toString().padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
};

/**
 * Insert the demo reservations on the sample units that exist in this tenant. Idempotent:
 * references already present (even if edited or cancelled since) are skipped. Works both
 * inside a tenant transaction (API) and as the owner role (seed script).
 */
export async function insertDemoBookings(
  tx: Transaction,
  tenantId: string,
  actorUserId: string | null,
): Promise<{ created: string[]; skipped: string[]; missingUnits: string[] }> {
  const codes = [...new Set(DEMO_BOOKING_SEED.map((b) => b.unitCode))];
  const unitRows = await tx
    .select({ unit: units, property: properties })
    .from(units)
    .innerJoin(
      properties,
      and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
    )
    .where(and(eq(units.tenantId, tenantId), inArray(units.code, codes), eq(units.isDemo, true)));
  const byCode = new Map(unitRows.map((r) => [r.unit.code, r]));
  const existing = new Set(
    (
      await tx
        .select({ reference: bookings.reference })
        .from(bookings)
        .where(
          and(
            eq(bookings.tenantId, tenantId),
            inArray(
              bookings.reference,
              DEMO_BOOKING_SEED.map((b) => b.reference),
            ),
          ),
        )
    ).map((r) => r.reference),
  );
  const known = new Set((await tx.select({ key: channels.key }).from(channels)).map((c) => c.key));

  const created: string[] = [];
  const skipped: string[] = [];
  const missingUnits = new Set<string>();
  for (const d of DEMO_BOOKING_SEED) {
    if (existing.has(d.reference)) {
      skipped.push(d.reference);
      continue;
    }
    const place = byCode.get(d.unitCode);
    if (
      !place ||
      place.unit.status === 'archived' ||
      place.property.status !== 'active' ||
      !known.has(d.channelKey)
    ) {
      missingUnits.add(d.unitCode);
      continue;
    }
    const today = todayIn(place.property.timeZone);
    const checkIn = addDays(today, d.checkInOffset);
    const base = computeFinancials({
      roomRevenue: times(d.nightlyRate, d.nights),
      cleaningFee: d.cleaningFee ?? '0.00',
      extraFees: '0.00',
      discountAmount: d.discount ?? '0.00',
      taxAmount: '0.00',
      taxLines: d.gstPercent ? [{ name: 'GST (demo rate)', ratePercent: d.gstPercent }] : [],
      otaCommission: '0.00',
      paymentFees: '0.00',
    });
    const financials = d.commissionPercent
      ? computeFinancials({
          ...base,
          taxLines: d.gstPercent ? [{ name: 'GST (demo rate)', ratePercent: d.gstPercent }] : [],
          otaCommission: share(base.grossAmount, Number(d.commissionPercent)),
        })
      : base;
    const booking = await insertBooking(tx, {
      tenantId,
      actorUserId,
      reference: d.reference,
      propertyId: place.property.id,
      unitId: place.unit.id,
      currency: place.property.currency,
      checkIn,
      checkOut: addDays(checkIn, d.nights),
      adults: d.adults,
      children: d.children ?? 0,
      infants: 0,
      guest: d.guest,
      channelKey: d.channelKey,
      externalBookingId: d.externalBookingId ?? null,
      status: d.status,
      cancellationReason: d.cancellationReason ?? null,
      internalNotes: d.notes ?? null,
      financials,
      origin: 'seeded',
    });
    if (d.payments?.length) {
      await tx.insert(payments).values(
        d.payments.map((p) => ({
          tenantId,
          bookingId: booking.id,
          kind: 'payment' as const,
          method: p.method,
          status: 'succeeded' as const,
          amount: share(financials.grossAmount, p.percent),
          currency: place.property.currency,
          paidAt: new Date(`${addDays(today, p.dayOffset)}T12:00:00+05:30`),
          reference: 'DEMO',
        })),
      );
      await refreshPaymentStatus(tx, tenantId, booking.id);
    }
    created.push(d.reference);
  }
  return { created, skipped, missingUnits: [...missingUnits] };
}
