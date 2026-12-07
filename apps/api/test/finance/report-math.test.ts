import { describe, expect, it } from 'vitest';
import {
  applyDiscount,
  buildReport,
  nightPart,
  paise,
  percent,
  perUnit,
  splitBooking,
  type OccupancyFact,
} from '../../src/finance/report-math.js';

const P = (v: string) => BigInt(v.replace('.', ''));
const zeroUnavailable = { owner: 0, maintenance: 0, hold: 0, inactive: 0, closed: 0, external: 0 };

describe('report arithmetic', () => {
  it('splits each amount over the nights without losing a paisa', () => {
    expect([0, 1, 2].map((i) => nightPart(100n, 3, i))).toEqual([34n, 33n, 33n]);
    for (const [total, n] of [
      [1n, 7],
      [999_999n, 13],
      [0n, 4],
      [123_456_789n, 365],
    ] as const) {
      const parts = Array.from({ length: n }, (_, i) => nightPart(total, n, i));
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
      expect(Math.max(...parts.map(Number)) - Math.min(...parts.map(Number))).toBeLessThanOrEqual(
        1,
      );
    }
  });

  it('takes the discount from room revenue first, then cleaning, then extras', () => {
    expect(applyDiscount({ room: 1000n, cleaning: 300n, extras: 200n, discount: 100n })).toEqual({
      room: 900n,
      cleaning: 300n,
      extras: 200n,
    });
    expect(applyDiscount({ room: 1000n, cleaning: 300n, extras: 200n, discount: 1100n })).toEqual({
      room: 0n,
      cleaning: 200n,
      extras: 200n,
    });
    expect(applyDiscount({ room: 1000n, cleaning: 300n, extras: 200n, discount: 1500n })).toEqual({
      room: 0n,
      cleaning: 0n,
      extras: 0n,
    });
  });

  it('reconciles a split booking to its financials, tax kept apart from revenue', () => {
    const m = {
      nights: 3,
      room: P('10000.00'),
      cleaning: P('600.00'),
      extras: P('250.50'),
      discount: P('400.00'),
      tax: P('1254.06'),
      commission: P('1500.01'),
      fees: P('99.99'),
    };
    const nights = splitBooking(m);
    const sum = (k: keyof (typeof nights)[number]) => nights.reduce((s, n) => s + n[k], 0n);
    expect(paise(sum('room'))).toBe('9600.00');
    expect(paise(sum('cleaning'))).toBe('600.00');
    expect(paise(sum('extras'))).toBe('250.50');
    expect(paise(sum('tax'))).toBe('1254.06');
    expect(paise(sum('commission'))).toBe('1500.01');
    expect(paise(sum('fees'))).toBe('99.99');
    // earned (pre-tax) + tax = the booking's gross amount
    const gross = m.room + m.cleaning + m.extras - m.discount + m.tax;
    expect(sum('room') + sum('cleaning') + sum('extras') + sum('tax')).toBe(gross);
  });

  it('rounds ratios half up and returns null when there is nothing to divide by', () => {
    expect(perUnit(1_360_000n, 7)).toBe('1942.86');
    expect(perUnit(100n, 0)).toBeNull();
    expect(percent(7, 25)).toBe('28.0');
    expect(percent(1, 3)).toBe('33.3');
    expect(percent(2, 3)).toBe('66.7');
    expect(percent(0, 0)).toBeNull();
    expect(paise(-5n)).toBe('-0.05');
  });

  it('builds totals, periods, properties and channel mix from facts', () => {
    const occ = (date: string, propertyId: string, sold: number, extra = {}): OccupancyFact => ({
      date,
      propertyId,
      unitNights: 2,
      sold,
      unavailable: { ...zeroUnavailable, ...extra },
    });
    const r = buildReport(
      {
        from: '2027-01-30',
        to: '2027-02-02',
        nights: [
          {
            date: '2027-01-31',
            propertyId: 'A',
            channelKey: 'airbnb',
            nights: 1,
            room: 300_000n,
            cleaning: 50_000n,
            extras: 0n,
            tax: 42_000n,
            commission: 45_000n,
            fees: 0n,
          },
          {
            date: '2027-02-01',
            propertyId: 'A',
            channelKey: 'direct',
            nights: 2,
            room: 500_000n,
            cleaning: 0n,
            extras: 10_000n,
            tax: 0n,
            commission: 0n,
            fees: 1_000n,
          },
        ],
        occupancy: [
          occ('2027-01-30', 'A', 0, { owner: 2 }),
          occ('2027-01-31', 'A', 1),
          occ('2027-02-01', 'A', 2),
          occ('2027-02-02', 'A', 0, { maintenance: 1 }),
        ],
        bookings: [
          {
            propertyId: 'A',
            channelKey: 'airbnb',
            status: 'confirmed',
            madeOn: '2027-01-30',
            checkIn: '2027-01-31',
            nights: 1,
            gross: 392_000n,
          },
          {
            propertyId: 'A',
            channelKey: 'direct',
            status: 'checked_in',
            madeOn: '2026-12-01',
            checkIn: '2027-02-01',
            nights: 2,
            gross: 510_000n,
          },
          {
            propertyId: 'A',
            channelKey: 'direct',
            status: 'cancelled',
            madeOn: '2027-02-01',
            checkIn: '2027-03-01',
            nights: 2,
            gross: 90_000n,
          },
          {
            propertyId: 'A',
            channelKey: 'direct',
            status: 'inquiry',
            madeOn: '2027-02-01',
            checkIn: '2027-03-05',
            nights: 2,
            gross: 0n,
          },
        ],
        cash: [{ date: '2027-02-01', propertyId: 'A', received: 200_000n, refunded: 50_000n }],
        expenses: [
          { date: '2027-02-02', propertyId: 'A', category: 'utilities', amount: 100_000n },
        ],
      },
      'month',
    );
    expect(r.totals).toMatchObject({
      roomRevenue: '8000.00',
      cleaningFees: '500.00',
      extraFees: '100.00',
      earnedRevenue: '8600.00',
      taxCollected: '420.00',
      otaCommission: '450.00',
      paymentFees: '10.00',
      netRevenue: '8140.00',
      expenses: '1000.00',
      operatingProfit: '7140.00',
      cashReceived: '2000.00',
      cashRefunded: '500.00',
      netCash: '1500.00',
      unitNights: 8,
      unavailableNights: 3,
      availableNights: 5,
      soldNights: 3,
      occupancy: '60.0',
      adr: '2666.67',
      revpar: '1600.00',
      bookingsMade: 2,
      cancelledBookings: 1,
      cancellationRate: '50.0',
      bookingValue: '3920.00',
      staysStarted: 2,
      averageLengthOfStay: '1.5',
    });
    expect(r.series.map((s) => s.period)).toEqual(['2027-01', '2027-02']);
    expect(r.series[0]).toMatchObject({
      roomRevenue: '3000.00',
      soldNights: 1,
      availableNights: 2,
    });
    expect(r.series[1]).toMatchObject({
      roomRevenue: '5000.00',
      soldNights: 2,
      expenses: '1000.00',
    });
    expect(r.channels).toEqual([
      expect.objectContaining({
        channelKey: 'direct',
        soldNights: 2,
        shareOfNights: '66.7',
        staysStarted: 1,
      }),
      expect.objectContaining({
        channelKey: 'airbnb',
        soldNights: 1,
        shareOfNights: '33.3',
        netRevenue: '3050.00',
      }),
    ]);
    expect(r.properties).toHaveLength(1);
  });
});
