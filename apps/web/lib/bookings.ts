/** Shapes of the bookings API (apps/api/src/bookings) and pure helpers for the UI. */
export const BOOKING_STATUSES = [
  'inquiry',
  'pending',
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type PaymentStatus =
  'unpaid' | 'partially_paid' | 'paid' | 'partially_refunded' | 'refunded';
export type BadgeVariant =
  'default' | 'primary' | 'outline' | 'success' | 'warning' | 'destructive';

export const STATUS_LABELS: Record<BookingStatus, string> = {
  inquiry: 'Inquiry',
  pending: 'Pending',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  checked_out: 'Checked out',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};
export const STATUS_VARIANTS: Record<BookingStatus, BadgeVariant> = {
  inquiry: 'outline',
  pending: 'warning',
  confirmed: 'primary',
  checked_in: 'success',
  checked_out: 'default',
  cancelled: 'destructive',
  no_show: 'destructive',
};
/** Button label for moving a booking to a status. */
export const TRANSITION_LABELS: Record<BookingStatus, string> = {
  inquiry: 'Mark as inquiry',
  pending: 'Mark as pending',
  confirmed: 'Confirm',
  checked_in: 'Check in',
  checked_out: 'Check out',
  cancelled: 'Cancel booking',
  no_show: 'Mark no-show',
};
export const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  unpaid: 'Unpaid',
  partially_paid: 'Part paid',
  paid: 'Paid',
  partially_refunded: 'Part refunded',
  refunded: 'Refunded',
};
export const PAYMENT_VARIANTS: Record<PaymentStatus, BadgeVariant> = {
  unpaid: 'warning',
  partially_paid: 'warning',
  paid: 'success',
  partially_refunded: 'default',
  refunded: 'default',
};
export const PAYMENT_METHODS = [
  ['upi', 'UPI'],
  ['cash', 'Cash'],
  ['bank_transfer', 'Bank transfer'],
  ['card', 'Card (recorded only)'],
  ['ota_payout', 'OTA payout'],
  ['other', 'Other'],
] as const;
export const METHOD_LABELS: Record<string, string> = Object.fromEntries(PAYMENT_METHODS);

export interface Channel {
  key: string;
  name: string;
  kind: string;
}

export interface BookingListItem {
  id: string;
  reference: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  infants: number;
  currency: string;
  channelKey: string;
  channelName: string;
  guestName: string | null;
  propertyId: string;
  propertyName: string;
  unitId: string;
  unitCode: string;
  unitName: string;
  grossAmount: string | null;
  netAmount: string | null;
}
export interface BookingList {
  items: BookingListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TaxLine {
  name: string;
  rate: string;
  ratePercent: string;
  taxableAmount: string;
  amount: string;
}
export interface BookingFinancials {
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
export interface Payment {
  id: string;
  kind: 'payment' | 'refund';
  method: string;
  status: string;
  amount: string;
  currency: string;
  paidAt: string;
  reference: string | null;
  notes: string | null;
}
export interface BookingEvent {
  id: string;
  eventType: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus | null;
  payload: Record<string, unknown> | null;
  occurredAt: string;
  actorName: string | null;
}
export interface Booking {
  id: string;
  reference: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  infants: number;
  currency: string;
  channelKey: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  internalNotes: string | null;
  createdAt: string;
  property: {
    id: string;
    name: string;
    code: string;
    timeZone: string;
    checkInTime: string;
    checkOutTime: string;
  };
  unit: { id: string; code: string; name: string; maxGuests: number; baseRate: string };
  guest: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    countryCode: string | null;
    /** Set when the guest's personal data was erased on request. */
    erasedAt: string | null;
  } | null;
  channel: Channel;
  externalBookingId: string | null;
  financials: BookingFinancials | null;
  payments: Payment[];
  balance: { paid: string; due: string; overpaid: string };
  events: BookingEvent[];
  conflicts: {
    id: string;
    reference: string;
    status: BookingStatus;
    checkIn: string;
    checkOut: string;
  }[];
  today: string;
  allowedTransitions: BookingStatus[];
  stayEditable: boolean;
}

export interface BookingSummary {
  today: string;
  arrivals: number;
  departures: number;
  inHouse: number;
  upcoming30Days: number;
  awaitingConfirmation: number;
}

/** Units the booking form can choose from (GET /units). */
export interface BookableUnit {
  id: string;
  code: string;
  name: string;
  maxGuests: number;
  baseRate: string;
  status: string;
  propertyId: string;
  propertyName: string;
  currency: string;
}

// ------------------------------------------------------------------ dates

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function nightsBetween(checkIn: string, checkOut: string): number {
  if (!DATE_RE.test(checkIn) || !DATE_RE.test(checkOut)) return 0;
  return Math.round(
    (Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000,
  );
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "12 Dec" or "12 Dec 2027" (year shown when not `currentYear`), for a YYYY-MM-DD date. */
export function shortDate(date: string, currentYear?: string): string {
  if (!DATE_RE.test(date)) return date;
  const d = new Date(`${date}T00:00:00Z`);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(currentYear && date.startsWith(currentYear) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(d);
}

// ------------------------------------------------------------------ money preview

const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
/** Decimal string → paise (bigint); '' counts as 0; invalid → null. */
export function toPaise(v: string): bigint | null {
  const s = v.trim();
  if (s === '') return 0n;
  if (!MONEY_RE.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return BigInt(w! + f.padEnd(2, '0'));
}
export function fromPaise(n: bigint): string {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(3, '0');
  return `${neg ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`;
}

export interface MoneyFields {
  roomRevenue: string;
  cleaningFee: string;
  extraFees: string;
  discountAmount: string;
  /** Tax: a percent applied to the taxable amount, or a typed amount when taxPercent is ''. */
  taxPercent: string;
  taxAmount: string;
  otaCommission: string;
  paymentFees: string;
}

/**
 * Same maths as the API (apps/api/src/bookings/financials.ts), for the live preview only:
 * the server recomputes and is the source of truth.
 */
export function previewTotals(
  m: MoneyFields,
):
  | { ok: true; taxable: string; tax: string; gross: string; net: string }
  | { ok: false; error: string } {
  const vals = {
    room: toPaise(m.roomRevenue),
    cleaning: toPaise(m.cleaningFee),
    extra: toPaise(m.extraFees),
    discount: toPaise(m.discountAmount),
    taxAmount: toPaise(m.taxAmount),
    commission: toPaise(m.otaCommission),
    fees: toPaise(m.paymentFees),
  };
  if (Object.values(vals).some((v) => v === null)) {
    return { ok: false, error: 'Amounts must be numbers with at most 2 decimals' };
  }
  const v = vals as Record<keyof typeof vals, bigint>;
  const charges = v.room + v.cleaning + v.extra;
  if (v.discount > charges) return { ok: false, error: 'The discount is more than the charges' };
  const taxable = charges - v.discount;
  let tax = v.taxAmount;
  if (m.taxPercent.trim() !== '') {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(m.taxPercent.trim()) || Number(m.taxPercent) > 100) {
      return { ok: false, error: 'Tax rate must be a percentage from 0 to 100' };
    }
    const bp = toPaise(m.taxPercent)!; // percent × 100
    tax = (taxable * bp + 5_000n) / 10_000n;
  }
  const gross = taxable + tax;
  return {
    ok: true,
    taxable: fromPaise(taxable),
    tax: fromPaise(tax),
    gross: fromPaise(gross),
    net: fromPaise(gross - v.commission - v.fees),
  };
}

/** nightly rate × nights, as a decimal string ('' when the rate is not a number). */
export function roomTotal(nightly: string, nights: number): string {
  const p = toPaise(nightly);
  if (p === null || nights <= 0) return '';
  return fromPaise(p * BigInt(nights));
}

/** Query string for the bookings list, leaving out empty and default values. */
export function bookingsQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || (k === 'page' && Number(v) === 1)) continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** Plain-language line for a history entry. */
export function describeEvent(e: BookingEvent): string {
  const p = e.payload ?? {};
  switch (e.eventType) {
    case 'created':
      return 'Booking created';
    case 'imported':
      return 'Imported from the booking source';
    case 'seeded':
      return 'Demo booking added';
    case 'status_changed':
      return `Status: ${e.fromStatus ? STATUS_LABELS[e.fromStatus] : '?'} → ${
        e.toStatus ? STATUS_LABELS[e.toStatus] : '?'
      }`;
    case 'cancelled':
      // Older entries carried the reason; newer ones leave it on the booking (privacy).
      return `Cancelled${typeof p.reason === 'string' ? `: ${p.reason}` : ''}`;
    case 'financials_updated': {
      const a = p.after as { grossAmount?: string } | undefined;
      return `Amounts updated${a?.grossAmount ? ` (total ${a.grossAmount})` : ''}`;
    }
    case 'payment_recorded':
      return `Payment recorded: ${String(p.amount ?? '')} by ${METHOD_LABELS[String(p.method)] ?? String(p.method ?? '')}`;
    case 'refund_recorded':
      return `Refund recorded: ${String(p.amount ?? '')}`;
    case 'payment_removed':
      return `Payment record removed: ${String(p.amount ?? '')}`;
    case 'updated': {
      const parts: string[] = [];
      const changes = (p.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      const names: Record<string, string> = {
        unitId: 'unit',
        checkIn: 'check-in',
        checkOut: 'check-out',
        adults: 'adults',
        children: 'children',
        infants: 'infants',
        channelKey: 'source',
      };
      for (const [k, c] of Object.entries(changes)) {
        parts.push(
          k === 'unitId' ? 'unit changed' : `${names[k] ?? k} ${String(c.from)} → ${String(c.to)}`,
        );
      }
      if (Array.isArray(p.guestFieldsChanged) && p.guestFieldsChanged.length)
        parts.push('guest details');
      if (p.notesChanged) parts.push('notes');
      if (p.externalReferenceChanged) parts.push('external reference');
      return `Edited: ${parts.join(', ') || 'details'}`;
    }
    default:
      return e.eventType.replace(/_/g, ' ');
  }
}
