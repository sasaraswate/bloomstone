import { describe, expect, it } from 'vitest';
import {
  computeFinancials,
  FinancialError,
  paymentStatusFor,
  prorate,
  times,
  type FinancialInput,
} from '../../src/bookings/financials.js';
import { nightsBetween } from '../../src/bookings/schemas.js';

const zero: FinancialInput = {
  roomRevenue: '0',
  cleaningFee: '0',
  extraFees: '0',
  discountAmount: '0',
  taxAmount: '0',
  taxLines: [],
  otaCommission: '0',
  paymentFees: '0',
};

describe('booking financials', () => {
  it('computes gross and net from the parts', () => {
    const f = computeFinancials({
      ...zero,
      roomRevenue: '10500',
      cleaningFee: '500',
      extraFees: '250.50',
      discountAmount: '1000',
      taxAmount: '512.53',
      otaCommission: '1771.35',
      paymentFees: '100',
    });
    expect(f).toMatchObject({
      roomRevenue: '10500.00',
      grossAmount: '10763.03', // 10500 + 500 + 250.50 - 1000 + 512.53
      netAmount: '8891.68', // 10763.03 - 1771.35 - 100
      taxLines: [],
    });
  });

  it('computes tax lines on the taxable amount, rounding half up to the paisa', () => {
    const f = computeFinancials({
      ...zero,
      roomRevenue: '3333.33',
      discountAmount: '0.03',
      taxLines: [
        { name: 'CGST', ratePercent: '2.5' },
        { name: 'SGST', ratePercent: '2.5' },
      ],
    });
    // taxable 3333.30; 2.5% = 83.3325 → 83.33 each
    expect(f.taxLines).toEqual([
      { name: 'CGST', rate: '0.0250', taxableAmount: '3333.30', amount: '83.33' },
      { name: 'SGST', rate: '0.0250', taxableAmount: '3333.30', amount: '83.33' },
    ]);
    expect(f.taxAmount).toBe('166.66');
    expect(f.grossAmount).toBe('3499.96');
    // tax lines win over a typed tax amount
    expect(
      computeFinancials({
        ...zero,
        roomRevenue: '100',
        taxAmount: '50',
        taxLines: [{ name: 'GST', ratePercent: '12' }],
      }).taxAmount,
    ).toBe('12.00');
    expect(
      computeFinancials({
        ...zero,
        roomRevenue: '0.10',
        taxLines: [{ name: 'GST', ratePercent: '5' }],
      }).taxAmount,
    ).toBe('0.01'); // 0.005 → 0.01
  });

  it('allows a negative net (commission above gross) but never a discount above the charges', () => {
    expect(computeFinancials({ ...zero, roomRevenue: '100', otaCommission: '150' }).netAmount).toBe(
      '-50.00',
    );
    expect(() =>
      computeFinancials({ ...zero, roomRevenue: '100', discountAmount: '100.01' }),
    ).toThrow(FinancialError);
  });

  it('works on large amounts without floating-point drift', () => {
    const f = computeFinancials({
      ...zero,
      roomRevenue: '99999999.99',
      taxLines: [{ name: 'GST', ratePercent: '18' }],
    });
    expect(f.taxAmount).toBe('18000000.00'); // 17999999.9982 → 18000000.00
    expect(f.grossAmount).toBe('117999999.99');
  });

  it('prices nights and re-prices a changed stay', () => {
    expect(times('3500', 3)).toBe('10500.00');
    expect(prorate('10000.00', 3, 4)).toBe('13333.33');
    expect(prorate('10000.00', 3, 2)).toBe('6666.67');
    expect(nightsBetween('2026-03-29', '2026-04-02')).toBe(4);
    expect(nightsBetween('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('derives the payment status', () => {
    expect(paymentStatusFor('1000.00', '0.00', '0.00')).toBe('unpaid');
    expect(paymentStatusFor('1000.00', '400.00', '0.00')).toBe('partially_paid');
    expect(paymentStatusFor('1000.00', '1000.00', '0.00')).toBe('paid');
    expect(paymentStatusFor('1000.00', '1200.00', '0.00')).toBe('paid');
    expect(paymentStatusFor('1000.00', '1000.00', '300.00')).toBe('partially_refunded');
    expect(paymentStatusFor('1000.00', '1000.00', '1000.00')).toBe('refunded');
    expect(paymentStatusFor('0.00', '0.00', '0.00')).toBe('unpaid');
  });
});
