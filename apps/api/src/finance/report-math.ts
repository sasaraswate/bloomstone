/**
 * Report arithmetic (playbook Prompt 12). Pure functions over facts loaded by ReportsService,
 * so every figure can be unit-tested and reconciled. Money is integer paise (bigint) until the
 * very end; see docs/REPORTS.md for the definition of each figure.
 */

/** Statuses whose nights are sold: the unit was taken off sale for the guest. */
export const SOLD_STATUSES = ['confirmed', 'checked_in', 'checked_out', 'no_show'] as const;

/** One booking's money split across its nights (see splitBooking). */
export interface BookingMoney {
  nights: number;
  room: bigint;
  cleaning: bigint;
  extras: bigint;
  discount: bigint;
  tax: bigint;
  commission: bigint;
  fees: bigint;
}

export interface NightShare {
  room: bigint;
  cleaning: bigint;
  extras: bigint;
  tax: bigint;
  commission: bigint;
  fees: bigint;
}

/**
 * The discount reduces room revenue first, then the cleaning fee, then extras (a booking's
 * discount can never exceed their sum; the database enforces it).
 */
export function applyDiscount(m: Pick<BookingMoney, 'room' | 'cleaning' | 'extras' | 'discount'>) {
  const max = (a: bigint, b: bigint) => (a > b ? a : b);
  const room = max(m.room - m.discount, 0n);
  const left1 = max(m.discount - m.room, 0n);
  const cleaning = max(m.cleaning - left1, 0n);
  const left2 = max(left1 - m.cleaning, 0n);
  const extras = m.extras - left2;
  return { room, cleaning, extras };
}

/** Share of `total` for night `index` of `n`: equal parts, leftover paise on the first nights. */
export function nightPart(total: bigint, n: number, index: number): bigint {
  const N = BigInt(n);
  return total / N + (BigInt(index) < total % N ? 1n : 0n);
}

/**
 * Every component of a booking spread evenly over its nights. The parts of each component add
 * up to exactly the booking's figure, so a report over the whole stay reconciles to the paisa.
 * (Mirrored in SQL by ReportsService; a test checks both agree.)
 */
export function splitBooking(m: BookingMoney): NightShare[] {
  const net = applyDiscount(m);
  return Array.from({ length: m.nights }, (_, i) => ({
    room: nightPart(net.room, m.nights, i),
    cleaning: nightPart(net.cleaning, m.nights, i),
    extras: nightPart(net.extras, m.nights, i),
    tax: nightPart(m.tax, m.nights, i),
    commission: nightPart(m.commission, m.nights, i),
    fees: nightPart(m.fees, m.nights, i),
  }));
}

// ------------------------------------------------------------------ facts from the database

/** Sold nights and their money, summed per date, property and channel. */
export interface NightFact {
  date: string;
  propertyId: string;
  channelKey: string;
  nights: number;
  room: bigint;
  cleaning: bigint;
  extras: bigint;
  tax: bigint;
  commission: bigint;
  fees: bigint;
}

export const UNAVAILABLE_REASONS = [
  'owner',
  'maintenance',
  'hold',
  'inactive',
  'closed',
  'external',
] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/** Unit-nights per date and property: sold, and unsold nights that could not be sold. */
export interface OccupancyFact {
  date: string;
  propertyId: string;
  unitNights: number;
  sold: number;
  unavailable: Record<UnavailableReason, number>;
}

export interface BookingFact {
  propertyId: string;
  channelKey: string;
  status: string;
  /** Local date the booking was made. */
  madeOn: string;
  checkIn: string;
  nights: number;
  gross: bigint;
}

export interface CashFact {
  date: string;
  propertyId: string;
  received: bigint;
  refunded: bigint;
}

export interface ExpenseFact {
  date: string;
  propertyId: string;
  category: string;
  amount: bigint;
}

export interface ReportFacts {
  from: string;
  to: string;
  nights: NightFact[];
  occupancy: OccupancyFact[];
  bookings: BookingFact[];
  cash: CashFact[];
  expenses: ExpenseFact[];
}

// ------------------------------------------------------------------ output

export const paise = (n: bigint): string => {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(3, '0');
  return `${neg ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`;
};

/** a / b rounded half up to the paisa; null when b is 0. */
export const perUnit = (a: bigint, b: number): string | null =>
  b === 0 ? null : paise((a * 2n + BigInt(b)) / (2n * BigInt(b)));

/** a / b as a percentage with one decimal ("63.4"); null when b is 0. */
export const percent = (a: number, b: number): string | null => {
  if (b === 0) return null;
  const tenths = Math.round((a * 1000) / b);
  return `${Math.trunc(tenths / 10)}.${Math.abs(tenths % 10)}`;
};

export interface Figures {
  /** Gross value (incl. tax) of sold bookings made in the period. */
  bookingValue: string;
  bookingsMade: number;
  cancelledBookings: number;
  /** Cancelled ÷ bookings made (inquiries excluded), %. */
  cancellationRate: string | null;
  /** Revenue earned on nights stayed in the period, before tax. */
  roomRevenue: string;
  cleaningFees: string;
  extraFees: string;
  earnedRevenue: string;
  /** Tax collected on those nights: owed to the government, never revenue. */
  taxCollected: string;
  otaCommission: string;
  paymentFees: string;
  /** Earned revenue − OTA commission − payment fees. */
  netRevenue: string;
  cashReceived: string;
  cashRefunded: string;
  netCash: string;
  expenses: string;
  /** Net revenue − expenses. */
  operatingProfit: string;
  unitNights: number;
  unavailableNights: number;
  unavailable: Record<UnavailableReason, number>;
  availableNights: number;
  soldNights: number;
  /** Sold ÷ available nights, %. */
  occupancy: string | null;
  /** Room revenue ÷ sold nights. */
  adr: string | null;
  /** Room revenue ÷ available nights. */
  revpar: string | null;
  /** Average nights of sold stays that start in the period. */
  averageLengthOfStay: string | null;
  staysStarted: number;
}

interface Acc {
  bookingValue: bigint;
  bookingsMade: number;
  cancelled: number;
  room: bigint;
  cleaning: bigint;
  extras: bigint;
  tax: bigint;
  commission: bigint;
  fees: bigint;
  received: bigint;
  refunded: bigint;
  expenses: bigint;
  unitNights: number;
  unavailable: Record<UnavailableReason, number>;
  sold: number;
  staysStarted: number;
  stayNights: number;
}

const emptyAcc = (): Acc => ({
  bookingValue: 0n,
  bookingsMade: 0,
  cancelled: 0,
  room: 0n,
  cleaning: 0n,
  extras: 0n,
  tax: 0n,
  commission: 0n,
  fees: 0n,
  received: 0n,
  refunded: 0n,
  expenses: 0n,
  unitNights: 0,
  unavailable: Object.fromEntries(UNAVAILABLE_REASONS.map((r) => [r, 0])) as Record<
    UnavailableReason,
    number
  >,
  sold: 0,
  staysStarted: 0,
  stayNights: 0,
});

const SOLD = new Set<string>(SOLD_STATUSES);

function addNight(a: Acc, n: NightFact) {
  a.room += n.room;
  a.cleaning += n.cleaning;
  a.extras += n.extras;
  a.tax += n.tax;
  a.commission += n.commission;
  a.fees += n.fees;
}

function addOccupancy(a: Acc, o: OccupancyFact) {
  a.unitNights += o.unitNights;
  a.sold += o.sold;
  for (const r of UNAVAILABLE_REASONS) a.unavailable[r] += o.unavailable[r];
}

function addBooking(a: Acc, b: BookingFact, from: string, to: string) {
  if (b.madeOn >= from && b.madeOn <= to && b.status !== 'inquiry') {
    a.bookingsMade += 1;
    if (b.status === 'cancelled') a.cancelled += 1;
    if (SOLD.has(b.status)) a.bookingValue += b.gross;
  }
  if (b.checkIn >= from && b.checkIn <= to && SOLD.has(b.status)) {
    a.staysStarted += 1;
    a.stayNights += b.nights;
  }
}

function figures(a: Acc): Figures {
  const earned = a.room + a.cleaning + a.extras;
  const net = earned - a.commission - a.fees;
  const unavailableNights = UNAVAILABLE_REASONS.reduce((s, r) => s + a.unavailable[r], 0);
  const available = a.unitNights - unavailableNights;
  return {
    bookingValue: paise(a.bookingValue),
    bookingsMade: a.bookingsMade,
    cancelledBookings: a.cancelled,
    cancellationRate: percent(a.cancelled, a.bookingsMade),
    roomRevenue: paise(a.room),
    cleaningFees: paise(a.cleaning),
    extraFees: paise(a.extras),
    earnedRevenue: paise(earned),
    taxCollected: paise(a.tax),
    otaCommission: paise(a.commission),
    paymentFees: paise(a.fees),
    netRevenue: paise(net),
    cashReceived: paise(a.received),
    cashRefunded: paise(a.refunded),
    netCash: paise(a.received - a.refunded),
    expenses: paise(a.expenses),
    operatingProfit: paise(net - a.expenses),
    unitNights: a.unitNights,
    unavailableNights,
    unavailable: { ...a.unavailable },
    availableNights: available,
    soldNights: a.sold,
    occupancy: percent(a.sold, available),
    adr: perUnit(a.room, a.sold),
    revpar: perUnit(a.room, available),
    averageLengthOfStay:
      a.staysStarted === 0
        ? null
        : (Math.round((a.stayNights * 10) / a.staysStarted) / 10).toFixed(1),
    staysStarted: a.staysStarted,
  };
}

export interface ChannelFigures {
  channelKey: string;
  staysStarted: number;
  soldNights: number;
  roomRevenue: string;
  earnedRevenue: string;
  otaCommission: string;
  netRevenue: string;
  shareOfNights: string | null;
  shareOfRevenue: string | null;
}

export interface Report {
  from: string;
  to: string;
  groupBy: 'day' | 'month';
  totals: Figures;
  series: ({ period: string } & Figures)[];
  properties: ({ propertyId: string } & Figures)[];
  channels: ChannelFigures[];
  expensesByCategory: { category: string; amount: string }[];
}

/** Calendar days from `from` to `to`, inclusive. */
export function daysInRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); ; t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > to) break;
    out.push(d);
  }
  return out;
}

export function buildReport(f: ReportFacts, groupBy: 'day' | 'month'): Report {
  const bucket = (d: string) => (groupBy === 'day' ? d : d.slice(0, 7));
  const total = emptyAcc();
  const byPeriod = new Map<string, Acc>();
  const byProperty = new Map<string, Acc>();
  const get = (m: Map<string, Acc>, k: string) => {
    let a = m.get(k);
    if (!a) m.set(k, (a = emptyAcc()));
    return a;
  };
  // Every period appears, even with no activity, so charts have no gaps.
  for (const d of daysInRange(f.from, f.to)) get(byPeriod, bucket(d));

  for (const n of f.nights) {
    for (const a of [total, get(byPeriod, bucket(n.date)), get(byProperty, n.propertyId)]) {
      addNight(a, n);
    }
  }
  for (const o of f.occupancy) {
    for (const a of [total, get(byPeriod, bucket(o.date)), get(byProperty, o.propertyId)]) {
      addOccupancy(a, o);
    }
  }
  for (const b of f.bookings) {
    addBooking(total, b, f.from, f.to);
    addBooking(get(byProperty, b.propertyId), b, f.from, f.to);
    // Per period: made in / starting in that period.
    if (b.madeOn >= f.from && b.madeOn <= f.to) {
      addBooking(get(byPeriod, bucket(b.madeOn)), { ...b, checkIn: '' }, f.from, f.to);
    }
    if (b.checkIn >= f.from && b.checkIn <= f.to) {
      addBooking(get(byPeriod, bucket(b.checkIn)), { ...b, madeOn: '' }, f.from, f.to);
    }
  }
  for (const c of f.cash) {
    for (const a of [total, get(byPeriod, bucket(c.date)), get(byProperty, c.propertyId)]) {
      a.received += c.received;
      a.refunded += c.refunded;
    }
  }
  const categories = new Map<string, bigint>();
  for (const e of f.expenses) {
    for (const a of [total, get(byPeriod, bucket(e.date)), get(byProperty, e.propertyId)]) {
      a.expenses += e.amount;
    }
    categories.set(e.category, (categories.get(e.category) ?? 0n) + e.amount);
  }

  // Channel mix: nights and revenue stayed in the period, stays starting in it.
  const ch = new Map<
    string,
    {
      stays: number;
      nights: number;
      room: bigint;
      earned: bigint;
      commission: bigint;
      fees: bigint;
    }
  >();
  const getCh = (k: string) => {
    let c = ch.get(k);
    if (!c)
      ch.set(k, (c = { stays: 0, nights: 0, room: 0n, earned: 0n, commission: 0n, fees: 0n }));
    return c;
  };
  for (const n of f.nights) {
    const c = getCh(n.channelKey);
    c.nights += n.nights;
    c.room += n.room;
    c.earned += n.room + n.cleaning + n.extras;
    c.commission += n.commission;
    c.fees += n.fees;
  }
  for (const b of f.bookings) {
    if (b.checkIn >= f.from && b.checkIn <= f.to && SOLD.has(b.status))
      getCh(b.channelKey).stays += 1;
  }
  const totalEarned = total.room + total.cleaning + total.extras;
  const channelNights = [...ch.values()].reduce((s, c) => s + c.nights, 0);
  const share = (a: bigint, b: bigint) => (b === 0n ? null : percent(Number(a), Number(b)));

  return {
    from: f.from,
    to: f.to,
    groupBy,
    totals: figures(total),
    series: [...byPeriod.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, a]) => ({ period, ...figures(a) })),
    properties: [...byProperty.entries()].map(([propertyId, a]) => ({
      propertyId,
      ...figures(a),
    })),
    channels: [...ch.entries()]
      .map(([channelKey, c]) => ({
        channelKey,
        staysStarted: c.stays,
        soldNights: c.nights,
        roomRevenue: paise(c.room),
        earnedRevenue: paise(c.earned),
        otaCommission: paise(c.commission),
        netRevenue: paise(c.earned - c.commission - c.fees),
        shareOfNights: percent(c.nights, channelNights),
        shareOfRevenue: share(c.earned, totalEarned),
      }))
      .sort((a, b) => b.soldNights - a.soldNights || a.channelKey.localeCompare(b.channelKey)),
    expensesByCategory: [...categories.entries()]
      .map(([category, amount]) => ({ category, amount: paise(amount) }))
      .sort((a, b) => a.category.localeCompare(b.category)),
  };
}
