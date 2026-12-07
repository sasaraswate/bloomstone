/** Market intelligence types and helpers (all figures come from the server). */

export const PROPERTY_TYPES = [
  'apartment',
  'villa',
  'homestay',
  'cottage',
  'hotel',
  'resort',
  'other',
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export interface Competitor {
  id: string;
  name: string;
  publicUrl: string | null;
  city: string | null;
  locality: string | null;
  latitude: string | null;
  longitude: string | null;
  propertyType: PropertyType | null;
  bedrooms: number | null;
  notes: string | null;
  isActive: boolean;
  rates: number;
  upcomingRates: number;
  firstNight: string | null;
  lastNight: string | null;
  lastCapturedAt: string | null;
  lastCapturedAgeDays: number | null;
  stale: boolean;
  sources: string[];
}

export interface CompetitorList {
  today: string;
  staleAfterDays: number;
  propertyCities: string[];
  items: Competitor[];
}

export interface CompetitorRate {
  id: string;
  stayDate: string;
  nightlyRate: string;
  currency: string;
  minStay: number | null;
  capturedAt: string;
  source: string;
  ageDays: number;
  stale: boolean;
  latest: boolean;
}

export interface ImportPreview {
  ok: boolean;
  dryRun: boolean;
  rows?: number;
  ratesCreated?: number;
  duplicates?: number;
  newCompetitors?: { name: string; city: string }[];
  warnings?: string[];
  ignoredColumns?: string[];
  sample?: {
    row: number;
    name: string;
    city: string;
    stayDate: string;
    nightlyRate: string;
    currency: string;
    minStay: number | null;
    capturedAt: string;
    source: string;
  }[];
  issues?: { row: number; column?: string; message: string }[];
}

export interface ComparisonCell {
  rate: string;
  minStay: number | null;
  capturedAt: string;
  ageDays: number;
  stale: boolean;
  source: string;
}

export interface ComparisonDay {
  date: string;
  count: number;
  staleCount: number;
  low: string | null;
  median: string | null;
  high: string | null;
  freshMedian: string | null;
  yourPrice: string | null;
  yourRecommended: string | null;
  rates: Record<string, ComparisonCell>;
}

export interface Comparison {
  property: { id: string; name: string; city: string; currency: string };
  unit: { id: string; code: string; name: string } | null;
  from: string;
  to: string;
  today: string;
  staleAfterDays: number;
  currency: string;
  competitors: {
    id: string;
    name: string;
    locality: string | null;
    propertyType: string | null;
    bedrooms: number | null;
    publicUrl: string | null;
  }[];
  days: ComparisonDay[];
  summary: {
    competitors: number;
    observations: number;
    otherCurrencyExcluded: number;
    lastCapturedAt: string | null;
    lastCapturedAgeDays: number | null;
    stale: boolean;
  };
  liveMarketData: boolean;
}

export function ageLabel(days: number | null): string {
  if (days === null) return 'never';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

export const capturedLabel = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'never';

/** Clean axis ticks (1, 2 or 5 × 10^n steps) covering [min, max]. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) {
    const v = Math.max(0, min);
    return [Math.floor(v * 0.9), Math.ceil(v * 1.1 || 1)];
  }
  const raw = (max - min) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v));
  return out;
}

export const tickLabel = (v: number) =>
  v >= 10_000 ? `₹${Math.round(v / 1000)}K` : `₹${v.toLocaleString('en-IN')}`;

/** Splits a series into runs of consecutive non-null points (gaps break the line). */
export function runs<T>(points: (T | null)[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  for (const p of points) {
    if (p === null) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out;
}
