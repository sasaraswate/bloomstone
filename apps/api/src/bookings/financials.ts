import { toScaled } from '../common/decimal.js';

/**
 * Booking money, computed in integer paise (never floats; ADR 0004). One function produces
 * every derived figure, so the API, the seed and the web preview all agree, and the database
 * re-checks the two identities on every write:
 *
 *   gross = room revenue + cleaning fee + extra fees - discount + tax
 *   net   = gross - OTA commission - payment fees
 *
 * Tax is either entered as one amount or computed from tax lines (name + rate, as a percent)
 * on the taxable amount (room + cleaning + extras - discount). Rates are data entered by the
 * user, never hard-coded: Indian GST on accommodation depends on the room tariff and changes
 * over time.
 */
export interface FinancialInput {
  roomRevenue: string;
  cleaningFee: string;
  extraFees: string;
  discountAmount: string;
  /** Used only when `taxLines` is empty. */
  taxAmount: string;
  /** Percent rates, e.g. "12" or "5.5". */
  taxLines: { name: string; ratePercent: string }[];
  otaCommission: string;
  paymentFees: string;
}

export interface TaxLine {
  name: string;
  /** Fraction (0.12 for 12%), as stored in booking_tax_lines.rate. */
  rate: string;
  taxableAmount: string;
  amount: string;
}

export interface Financials {
  roomRevenue: string;
  cleaningFee: string;
  extraFees: string;
  discountAmount: string;
  taxAmount: string;
  grossAmount: string;
  otaCommission: string;
  paymentFees: string;
  netAmount: string;
  taxLines: TaxLine[];
}

export class FinancialError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

const p = (v: string) => toScaled(v, 2);

/** Integer with `scale` implied decimals → decimal string ("123456", 2 → "1234.56"). */
function fixed(n: bigint, scale: number): string {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(scale + 1, '0');
  return `${neg ? '-' : ''}${s.slice(0, -scale)}.${s.slice(-scale)}`;
}
const paise = (n: bigint) => fixed(n, 2);

/** amount * percent / 100, rounded half up to the paisa. percent has up to 2 decimals. */
function percentOf(amountPaise: bigint, percent: string): bigint {
  const bp = toScaled(percent, 2); // percent * 100
  const num = amountPaise * bp; // paise * percent * 100
  const den = 10_000n;
  return (num + den / 2n) / den;
}

export function computeFinancials(input: FinancialInput): Financials {
  const room = p(input.roomRevenue);
  const cleaning = p(input.cleaningFee);
  const extra = p(input.extraFees);
  const discount = p(input.discountAmount);
  const commission = p(input.otaCommission);
  const fees = p(input.paymentFees);
  const charges = room + cleaning + extra;
  if (discount > charges) {
    throw new FinancialError(
      'discountAmount',
      'The discount cannot be more than the room revenue, cleaning fee and extras together',
    );
  }
  const taxable = charges - discount;
  let tax: bigint;
  let lines: TaxLine[] = [];
  if (input.taxLines.length > 0) {
    lines = input.taxLines.map((l) => {
      const amount = percentOf(taxable, l.ratePercent);
      return {
        name: l.name,
        // percent with 2 decimals = basis points = the fraction with 4 decimals
        rate: fixed(toScaled(l.ratePercent, 2), 4),
        taxableAmount: paise(taxable),
        amount: paise(amount),
      };
    });
    tax = lines.reduce((s, l) => s + p(l.amount), 0n);
  } else {
    tax = p(input.taxAmount);
  }
  const gross = taxable + tax;
  const net = gross - commission - fees;
  return {
    roomRevenue: paise(room),
    cleaningFee: paise(cleaning),
    extraFees: paise(extra),
    discountAmount: paise(discount),
    taxAmount: paise(tax),
    grossAmount: paise(gross),
    otaCommission: paise(commission),
    paymentFees: paise(fees),
    netAmount: paise(net),
    taxLines: lines,
  };
}

/** Rounded share of `total` for `nights` out of `oldNights` (re-pricing after a date change). */
export function prorate(total: string, oldNights: number, nights: number): string {
  if (oldNights <= 0) return paise(0n);
  const t = p(total) * BigInt(nights);
  const d = BigInt(oldNights);
  return paise((t + d / 2n) / d);
}

/** nightly rate × nights. */
export function times(rate: string, nights: number): string {
  return paise(p(rate) * BigInt(nights));
}

export type PaymentStatus =
  'unpaid' | 'partially_paid' | 'paid' | 'partially_refunded' | 'refunded';

/**
 * Payment status from the succeeded payment records and the gross amount:
 * nothing received → unpaid; everything received was refunded → refunded; some refunds →
 * partially_refunded; received ≥ gross → paid; otherwise partially_paid.
 */
export function paymentStatusFor(gross: string, paid: string, refunded: string): PaymentStatus {
  const g = p(gross);
  const in_ = p(paid);
  const out = p(refunded);
  if (in_ === 0n) return 'unpaid';
  if (out >= in_) return 'refunded';
  if (out > 0n) return 'partially_refunded';
  if (in_ >= g) return 'paid';
  return 'partially_paid';
}
