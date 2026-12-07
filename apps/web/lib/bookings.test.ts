import { describe, expect, it } from 'vitest';
import {
  addDays,
  bookingsQuery,
  describeEvent,
  nightsBetween,
  previewTotals,
  roomTotal,
  shortDate,
  type BookingEvent,
} from './bookings';

const blank = {
  roomRevenue: '',
  cleaningFee: '',
  extraFees: '',
  discountAmount: '',
  taxPercent: '',
  taxAmount: '',
  otaCommission: '',
  paymentFees: '',
};

describe('booking helpers', () => {
  it('previews totals with the same maths as the API', () => {
    expect(
      previewTotals({
        ...blank,
        roomRevenue: '10500',
        cleaningFee: '500',
        taxPercent: '5',
        otaCommission: '1732.50',
      }),
    ).toEqual({ ok: true, taxable: '11000.00', tax: '550.00', gross: '11550.00', net: '9817.50' });
    // half-up rounding to the paisa, like the server
    expect(previewTotals({ ...blank, roomRevenue: '3333.30', taxPercent: '2.5' })).toMatchObject({
      tax: '83.33',
    });
    expect(previewTotals({ ...blank, roomRevenue: '100', taxAmount: '7.25' })).toMatchObject({
      gross: '107.25',
    });
    expect(previewTotals({ ...blank, roomRevenue: '100', discountAmount: '101' })).toMatchObject({
      ok: false,
    });
    expect(previewTotals({ ...blank, roomRevenue: '1,000' })).toMatchObject({ ok: false });
    expect(previewTotals({ ...blank, roomRevenue: '100', taxPercent: '101' })).toMatchObject({
      ok: false,
    });
  });

  it('works with dates and nights', () => {
    expect(nightsBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(nightsBetween('', '2027-01-02')).toBe(0);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(roomTotal('3500', 3)).toBe('10500.00');
    expect(roomTotal('abc', 3)).toBe('');
    expect(shortDate('2026-12-04', '2026')).toBe('4 Dec');
    expect(shortDate('2027-01-02', '2026')).toBe('2 Jan 2027');
  });

  it('builds list URLs without defaults', () => {
    expect(bookingsQuery({ q: 'asha', status: '', page: 1 })).toBe('?q=asha');
    expect(bookingsQuery({ page: 2, view: 'past' })).toBe('?page=2&view=past');
    expect(bookingsQuery({})).toBe('');
  });

  it('describes history entries without needing personal data', () => {
    const e = (over: Partial<BookingEvent>): BookingEvent => ({
      id: '1',
      eventType: 'updated',
      fromStatus: null,
      toStatus: null,
      payload: null,
      occurredAt: '2026-12-04T10:00:00Z',
      actorName: null,
      ...over,
    });
    expect(
      describeEvent(
        e({ eventType: 'status_changed', fromStatus: 'confirmed', toStatus: 'checked_in' }),
      ),
    ).toBe('Status: Confirmed → Checked in');
    expect(
      describeEvent(
        e({
          payload: {
            changes: { checkOut: { from: '2026-12-05', to: '2026-12-06' } },
            guestFieldsChanged: ['email'],
            notesChanged: true,
          },
        }),
      ),
    ).toBe('Edited: check-out 2026-12-05 → 2026-12-06, guest details, notes');
    expect(describeEvent(e({ eventType: 'cancelled', payload: { reason: 'Plans changed' } }))).toBe(
      'Cancelled: Plans changed',
    );
    expect(
      describeEvent(
        e({ eventType: 'payment_recorded', payload: { amount: '500.00', method: 'upi' } }),
      ),
    ).toBe('Payment recorded: 500.00 by UPI');
  });
});
