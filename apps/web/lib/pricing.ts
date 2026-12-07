/** Dynamic pricing types and display helpers (the server computes every price). */

export type PricingMode = 'manual' | 'assisted' | 'automated';
export type PriceSource = 'base' | 'recommendation' | 'manual_override';

export interface PricingUnit {
  id: string;
  code: string;
  name: string;
  status: string;
  baseRate: string;
  minRate: string;
  maxRate: string;
  propertyId: string;
  propertyName: string;
  city: string;
  currency: string;
  mode: PricingMode;
  useCompetitorRates: boolean | null;
}

export interface PriceDay {
  date: string;
  weekday: number;
  price: string;
  source: PriceSource;
  override: { price: string; expiresAt: string | null; reason: string | null } | null;
  overrideExpired: boolean;
  recommended: string;
  bounded: 'min' | 'max' | null;
  explanation: string;
  steps: { ruleId: string; name: string; ruleType: string; label: string }[];
  skipped: { ruleId: string; name: string; reason: string }[];
  appliedRuleIds: string[];
  differs: boolean;
  minStay: number;
  minStaySource: 'manual' | 'rule' | 'gap_night' | 'default';
  occupancyPercent: number | null;
  unitsLeft: number | null;
  unitsTotal: number;
  held: boolean;
  closed: boolean;
  past: boolean;
  competitor: {
    median: string | null;
    samples: number;
    staleSamples: number;
    ageDays: number | null;
  } | null;
}

export interface PriceCalendar {
  unit: {
    id: string;
    code: string;
    name: string;
    propertyName: string;
    city: string;
    timeZone: string;
    currency: string;
    baseRate: string;
    minRate: string;
    maxRate: string;
    baseMinStay: number;
    profile: { mode: PricingMode; roundingIncrement: string; useCompetitorRates: boolean };
  };
  today: string;
  from: string;
  to: string;
  days: PriceDay[];
  summary: {
    nights: number;
    averagePrice: string | null;
    averageRecommended: string | null;
    nightsDiffering: number;
    overrides: number;
  };
  dataSources: {
    liveMarketData: boolean;
    competitor: {
      kind: 'manual';
      listings: number;
      nightsWithRates: number;
      newestCapturedOn: string | null;
      fresh: boolean;
    };
  };
}

export type ChangeAction =
  | { type: 'approve' }
  | { type: 'clear_override' }
  | { type: 'set_price'; price: string; expiresAfter?: string | null; reason?: string | null }
  | { type: 'min_stay'; minNights: number | null };

export interface PreviewRow {
  date: string;
  before: { price: string; source: PriceSource; minStay: number };
  after: { price: string; source: PriceSource; minStay: number };
  status: 'change' | 'unchanged' | 'skipped';
  note: string | null;
  explanation: string;
}

export interface Preview {
  rows: PreviewRow[];
  changes: number;
  expected: { date: string; price: string; minStay: number }[];
}

export interface PricingRule {
  id: string;
  name: string;
  scope: 'tenant' | 'property' | 'unit';
  propertyId: string | null;
  unitId: string | null;
  propertyName: string | null;
  unitCode: string | null;
  ruleType: RuleType;
  priority: number;
  adjustmentType: 'percent' | 'fixed' | 'set_price' | 'restriction';
  adjustmentValue: string | null;
  conditions: Record<string, unknown>;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
}

export const RULE_TYPES = [
  'weekday_weekend',
  'season',
  'date_range',
  'event',
  'occupancy',
  'lead_time',
  'competitor',
  'min_stay',
  'gap_night',
] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export const RULE_TYPE_LABELS: Record<RuleType, string> = {
  weekday_weekend: 'Day of week',
  season: 'Season (every year)',
  date_range: 'Date range',
  event: 'Local event',
  occupancy: 'Occupancy band',
  lead_time: 'Lead time',
  competitor: 'Competitor rates',
  min_stay: 'Minimum stay',
  gap_night: 'Gap nights',
};

export const MODE_LABELS: Record<PricingMode, string> = {
  manual: 'Manual',
  assisted: 'Assisted',
  automated: 'Automated',
};

export const SOURCE_LABELS: Record<PriceSource, string> = {
  base: 'Base price',
  recommendation: 'Approved recommendation',
  manual_override: 'Manual override',
};

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const isDate = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** "6200.00" → "₹6,200"; paise kept only when non-zero. */
export function rupees(amount: string | null | undefined): string {
  if (!amount) return '—';
  const [whole, frac = '00'] = amount.split('.');
  const n = new Intl.NumberFormat('en-IN').format(BigInt(whole!.replace('-', '')));
  return `${amount.startsWith('-') ? '−' : ''}₹${n}${frac !== '00' ? `.${frac.padEnd(2, '0')}` : ''}`;
}

export function dayLabel(date: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * Sequential heat ramp (one hue, light → dark) for price within the unit's min–max range.
 * Seven steps; text colour switches to white on the darker steps for contrast.
 */
export const HEAT_STEPS = [
  '#cce3fd',
  '#9dc8f7',
  '#6aabf1',
  '#338ced',
  '#2370cd',
  '#1757ac',
  '#0e3d7e',
] as const;

export function heatStep(price: string, min: string, max: string): number {
  const p = Number(price);
  const lo = Number(min);
  const hi = Number(max);
  if (!(hi > lo)) return 3;
  const t = (p - lo) / (hi - lo);
  return Math.min(HEAT_STEPS.length - 1, Math.max(0, Math.floor(t * HEAT_STEPS.length)));
}

export const heatText = (step: number) => (step >= 4 ? '#ffffff' : '#191919');

/** Price bands shown in the legend, one per step, in rupees. */
export function heatLegend(min: string, max: string): { step: number; from: number; to: number }[] {
  const lo = Number(min);
  const hi = Number(max);
  const w = (hi - lo) / HEAT_STEPS.length;
  return HEAT_STEPS.map((_, i) => ({
    step: i,
    from: Math.round(lo + w * i),
    to: Math.round(lo + w * (i + 1)),
  }));
}

/** Weeks (Monday first) covering the days; empty cells are null. */
export function weekGrid<T extends { date: string; weekday: number }>(days: T[]): (T | null)[][] {
  const weeks: (T | null)[][] = [];
  let week: (T | null)[] = [];
  if (days.length) for (let i = 1; i < days[0]!.weekday; i++) week.push(null);
  for (const d of days) {
    week.push(d);
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length) {
    while (week.length < 7) week.push(null);
    weeks.push(week);
  }
  return weeks;
}

/** Dates between a and b inclusive (either order). */
export function dateRange(a: string, b: string): string[] {
  const [from, to] = a <= b ? [a, b] : [b, a];
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** One-line description of what a rule does, e.g. "Fri, Sat: +20%". */
export function describeRule(r: PricingRule): string {
  const c = r.conditions as Record<string, unknown>;
  const v = r.adjustmentValue ?? '';
  const effect =
    r.adjustmentType === 'percent'
      ? r.ruleType === 'competitor'
        ? `move ${c.weightPercent ?? 50}% of the way to the market median${
            Number(c.offsetPercent ?? 0)
              ? ` ${Number(c.offsetPercent) > 0 ? '+' : '−'}${Math.abs(Number(c.offsetPercent))}%`
              : ''
          }, at most ±${v}%`
        : `${Number(v) >= 0 ? '+' : '−'}${Math.abs(Number(v))}%`
      : r.adjustmentType === 'fixed'
        ? `${Number(v) >= 0 ? '+' : '−'}₹${new Intl.NumberFormat('en-IN').format(Math.abs(Number(v)))}`
        : r.adjustmentType === 'set_price'
          ? `price ${rupees(Number(v).toFixed(2))}`
          : '';
  const days = (w: unknown) =>
    Array.isArray(w) && w.length ? w.map((d) => WEEKDAYS[Number(d) - 1]).join(', ') : 'every day';
  let when = '';
  switch (r.ruleType) {
    case 'weekday_weekend':
      when = days(c.weekdays);
      break;
    case 'season':
      when = `${c.from} to ${c.to} each year`;
      break;
    case 'date_range':
    case 'event':
      when = `${r.startDate} to ${r.endDate}`;
      break;
    case 'occupancy':
      when = `occupancy ${c.minPercent}–${c.maxPercent}%`;
      break;
    case 'lead_time':
      when =
        c.minDays !== undefined && c.maxDays !== undefined
          ? `${c.minDays}–${c.maxDays} days ahead`
          : c.minDays !== undefined
            ? `${c.minDays}+ days ahead`
            : `0–${c.maxDays} days ahead`;
      break;
    case 'competitor':
      when = `${Number(c.minSamples ?? 1) > 1 ? `at least ${c.minSamples} listings with ` : ''}competitor rates under ${c.maxAgeDays ?? 7} days old`;
      break;
    case 'min_stay':
      return `${days(c.weekdays)}: at least ${c.minNights} nights`;
    case 'gap_night':
      return `gaps of up to ${c.maxGapNights} nights between stays: minimum stay lowered to the gap`;
  }
  const window =
    r.ruleType !== 'date_range' && r.ruleType !== 'event' && (r.startDate || r.endDate)
      ? ` (only ${r.startDate ?? '…'} to ${r.endDate ?? '…'})`
      : '';
  return `${when}: ${effect}${window}`;
}

export function scopeLabel(r: PricingRule): string {
  if (r.scope === 'unit') return `Unit ${r.unitCode ?? ''}`.trim();
  if (r.scope === 'property') return r.propertyName ?? 'Property';
  return 'All properties';
}
