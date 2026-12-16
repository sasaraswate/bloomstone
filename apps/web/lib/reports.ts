/** Reports and expenses: types, labels and date helpers (data comes from /api/v1/reports). */

export const REPORT_TABS = [
  ['/reports', 'Overview'],
  ['/expenses', 'Expenses'],
] as const;

export const UNAVAILABLE_REASONS = [
  'owner',
  'maintenance',
  'hold',
  'inactive',
  'closed',
  'external',
] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

export const UNAVAILABLE_LABELS: Record<UnavailableReason, string> = {
  owner: 'Owner blocks',
  maintenance: 'Maintenance blocks',
  hold: 'Holds',
  inactive: 'Inactive units',
  closed: 'Closed by hand',
  external: 'Booked on other sites (iCal)',
};

export interface Figures {
  bookingValue: string;
  bookingsMade: number;
  cancelledBookings: number;
  cancellationRate: string | null;
  roomRevenue: string;
  cleaningFees: string;
  extraFees: string;
  earnedRevenue: string;
  taxCollected: string;
  otaCommission: string;
  paymentFees: string;
  netRevenue: string;
  cashReceived: string;
  cashRefunded: string;
  netCash: string;
  expenses: string;
  operatingProfit: string;
  unitNights: number;
  unavailableNights: number;
  unavailable: Record<UnavailableReason, number>;
  availableNights: number;
  soldNights: number;
  occupancy: string | null;
  adr: string | null;
  revpar: string | null;
  averageLengthOfStay: string | null;
  staysStarted: number;
}

export interface ReportData {
  currency: string;
  propertyId: string | null;
  from: string;
  to: string;
  groupBy: 'day' | 'month';
  totals: Figures;
  series: ({ period: string } & Figures)[];
  properties: ({ propertyId: string; propertyName: string } & Figures)[];
  channels: {
    channelKey: string;
    channelName: string;
    staysStarted: number;
    soldNights: number;
    roomRevenue: string;
    earnedRevenue: string;
    otaCommission: string;
    netRevenue: string;
    shareOfNights: string | null;
    shareOfRevenue: string | null;
  }[];
  expensesByCategory: { category: string; amount: string }[];
  propertyOptions: { id: string; name: string; currency: string; archived: boolean }[];
  otherCurrencies: { currency: string; properties: number }[];
}

export const EXPENSE_CATEGORIES = [
  'rent',
  'utilities',
  'cleaning',
  'toiletries',
  'marketing',
  'maintenance',
  'commissions',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Rent / lease',
  utilities: 'Utilities',
  cleaning: 'Cleaning',
  toiletries: 'Toiletries and supplies',
  marketing: 'Marketing',
  maintenance: 'Maintenance and repairs',
  commissions: 'Other commissions',
  other: 'Other',
};

export const categoryLabel = (c: string) => EXPENSE_CATEGORY_LABELS[c as ExpenseCategory] ?? c;

export interface Expense {
  id: string;
  propertyId: string;
  propertyName: string;
  unitId: string | null;
  unitCode: string | null;
  category: ExpenseCategory;
  amount: string;
  currency: string;
  expenseDate: string;
  vendor: string | null;
  notes: string | null;
  receiptRef: string | null;
  isDemo: boolean;
  createdByUserId: string | null;
  createdByName: string | null;
}

export interface ExpenseList {
  /** 'all': every member's expenses; 'mine': only the ones the signed-in member added. */
  scope: 'all' | 'mine';
  items: Expense[];
  totals: { currency: string; total: string; byCategory: { category: string; amount: string }[] }[];
}

// ------------------------------------------------------------------ dates

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (v: string) => {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const monthEnd = (date: string) => {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const prevMonth = (date: string) => addDays(monthStart(date), -1);

export const PRESETS = [
  ['this-month', 'This month'],
  ['last-month', 'Last month'],
  ['last-30', 'Last 30 days'],
  ['next-30', 'Next 30 days'],
  ['this-year', 'This year'],
] as const;
export type Preset = (typeof PRESETS)[number][0];

/** Inclusive first and last day of a preset period, relative to `today`. */
export function presetRange(preset: Preset, today: string): { from: string; to: string } {
  switch (preset) {
    case 'this-month':
      return { from: monthStart(today), to: monthEnd(today) };
    case 'last-month':
      return { from: monthStart(prevMonth(today)), to: prevMonth(today) };
    case 'last-30':
      return { from: addDays(today, -29), to: today };
    case 'next-30':
      return { from: today, to: addDays(today, 29) };
    case 'this-year':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  }
}

/** "Dec 2026" or "7 Dec" labels for report periods. */
export function periodLabel(period: string): string {
  if (/^\d{4}-\d{2}$/.test(period)) {
    return new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-IN', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
  return new Date(`${period}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function reportQuery(p: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** "−₹1,200" style signed money for profit lines. */
export const isNegative = (amount: string) => amount.startsWith('-');
