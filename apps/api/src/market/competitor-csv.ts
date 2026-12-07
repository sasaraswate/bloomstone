import { CsvError, parseCsv, restoreFormula } from '../common/csv.js';
import { normalizeDecimal } from '../common/decimal.js';
import { addDays } from '../pricing/engine.js';
import { zonedMidnight } from '../bookings/dates.js';

/**
 * Competitor rates CSV (playbook Prompt 10). Rates are collected by the user from sources
 * they are allowed to use and say so in `source`; Bloomstone never fetches or scrapes OTA
 * pages. The whole file is validated before anything is saved.
 */
export const COMPETITOR_COLUMNS = [
  'competitor_name',
  'city',
  'stay_date',
  'nightly_rate',
  'currency',
  'min_stay',
  'captured_at',
  'source',
  'locality',
  'property_type',
  'bedrooms',
  'public_url',
] as const;
const REQUIRED = ['competitor_name', 'city', 'stay_date', 'nightly_rate'] as const;
const KNOWN = new Set<string>([...COMPETITOR_COLUMNS, 'captured_on']);
export const MAX_COMPETITOR_ROWS = 5000;
/** Stay dates accepted: up to a year back (history) and two years ahead. */
export const STAY_DATE_PAST_DAYS = 365;
export const STAY_DATE_FUTURE_DAYS = 730;
export const DEFAULT_SOURCE = 'CSV import';

export const PROPERTY_TYPES = [
  'apartment',
  'villa',
  'homestay',
  'cottage',
  'hotel',
  'resort',
  'other',
] as const;

export interface CompetitorRow {
  row: number;
  name: string;
  city: string;
  stayDate: string;
  nightlyRate: string;
  currency: string;
  minStay: number | null;
  capturedAt: Date;
  source: string;
  locality: string | null;
  propertyType: string | null;
  bedrooms: number | null;
  publicUrl: string | null;
}

export interface CsvIssue {
  row: number;
  column?: string;
  message: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/;
export function isIsoDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

let currencies: Set<string> | null = null;
/** ISO 4217 codes known to the runtime (Intl), e.g. INR, USD, EUR. */
export function isCurrency(code: string): boolean {
  currencies ??= new Set(Intl.supportedValuesOf('currency'));
  return currencies.has(code);
}

/** http(s) URL without credentials, or null when not acceptable. */
export function cleanPublicUrl(v: string): string | null {
  try {
    const u = new URL(v);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Capture time: a date (start of that day in the workspace time zone) or a date-time; a
 * date-time without an offset is read in the workspace time zone.
 */
export function parseCapturedAt(v: string, timeZone: string): Date | null {
  if (isIsoDate(v)) return zonedMidnight(v, timeZone);
  const m = DATETIME.exec(v);
  if (!m || !isIsoDate(m[1]!)) return null;
  const [h, min, sec] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
  if (h > 23 || min > 59 || sec > 59) return null;
  if (m[5]) {
    const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}${m[5]}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return new Date(zonedMidnight(m[1]!, timeZone).getTime() + ((h * 60 + min) * 60 + sec) * 1000);
}

export function competitorTemplate(): string {
  return (
    `${COMPETITOR_COLUMNS.join(',')}\r\n` +
    'Example Homestay,Goa,2027-01-15,4500,INR,2,2027-01-02T10:30,Checked the public listing page by hand,Candolim,homestay,1,https://example.com/listing\r\n'
  );
}

/** Parse and validate the whole file; returns rows or every issue found. */
export function parseCompetitorCsv(
  text: string,
  opts: { today: string; timeZone: string; now?: Date },
):
  | { ok: true; rows: CompetitorRow[]; ignoredColumns: string[] }
  | { ok: false; issues: CsvIssue[] } {
  const now = opts.now ?? new Date();
  let records: string[][];
  try {
    records = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ''));
  } catch (e) {
    if (e instanceof CsvError) return { ok: false, issues: [{ row: e.line, message: e.message }] };
    throw e;
  }
  if (records.length < 2) {
    return { ok: false, issues: [{ row: 1, message: 'the file has no rows below the header' }] };
  }
  const header = records[0]!.map((h) => h.trim().toLowerCase());
  const issues: CsvIssue[] = [];
  for (const c of REQUIRED) {
    if (!header.includes(c)) issues.push({ row: 1, column: c, message: 'missing column' });
  }
  const dupes = header.filter((h, i) => h && header.indexOf(h) !== i);
  for (const d of new Set(dupes))
    issues.push({ row: 1, column: d, message: 'column appears twice' });
  if (issues.length) return { ok: false, issues };
  if (records.length - 1 > MAX_COMPETITOR_ROWS) {
    return {
      ok: false,
      issues: [{ row: 1, message: `at most ${MAX_COMPETITOR_ROWS} rows per file` }],
    };
  }
  const col = (r: string[], name: string) => {
    const i = header.indexOf(name);
    return i < 0 ? '' : restoreFormula((r[i] ?? '').trim());
  };
  const earliest = addDays(opts.today, -STAY_DATE_PAST_DAYS);
  const latest = addDays(opts.today, STAY_DATE_FUTURE_DAYS);
  const seen = new Map<string, number>();
  const rows: CompetitorRow[] = [];
  records.slice(1).forEach((r, idx) => {
    const row = idx + 2;
    const bad = (column: string, message: string) => issues.push({ row, column, message });
    const name = col(r, 'competitor_name');
    const city = col(r, 'city');
    const stayDate = col(r, 'stay_date');
    const rate = col(r, 'nightly_rate').replace(/[₹,\s]/g, '');
    const currency = (col(r, 'currency') || 'INR').toUpperCase();
    const capturedText = col(r, 'captured_at') || col(r, 'captured_on');
    const source = col(r, 'source') || DEFAULT_SOURCE;
    const minStayText = col(r, 'min_stay');
    const locality = col(r, 'locality');
    const propertyType = col(r, 'property_type').toLowerCase();
    const bedroomsText = col(r, 'bedrooms');
    const urlText = col(r, 'public_url');

    if (!name || name.length > 120) bad('competitor_name', 'enter a name (up to 120 characters)');
    if (!city || city.length > 80) bad('city', 'enter the city (up to 80 characters)');
    if (!isIsoDate(stayDate)) bad('stay_date', 'use a real date as YYYY-MM-DD');
    else if (stayDate < earliest || stayDate > latest) {
      bad('stay_date', `must be between ${earliest} and ${latest}`);
    }
    let nightlyRate = '';
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(rate) || Number(rate) <= 0) {
      bad('nightly_rate', 'enter an amount above zero, e.g. 4500');
    } else nightlyRate = normalizeDecimal(rate);
    if (!/^[A-Z]{3}$/.test(currency) || !isCurrency(currency)) {
      bad('currency', 'use an ISO currency code such as INR');
    }
    let capturedAt = now;
    if (capturedText) {
      const d = parseCapturedAt(capturedText, opts.timeZone);
      if (!d)
        bad('captured_at', 'use YYYY-MM-DD or YYYY-MM-DDTHH:MM (optionally with Z or +05:30)');
      else if (d.getTime() > now.getTime() + 5 * 60_000)
        bad('captured_at', 'cannot be in the future');
      else capturedAt = d;
    }
    if (source.length > 120) bad('source', 'up to 120 characters');
    let minStay: number | null = null;
    if (minStayText) {
      const n = Number(minStayText);
      if (!Number.isInteger(n) || n < 1 || n > 30) bad('min_stay', 'a whole number from 1 to 30');
      else minStay = n;
    }
    if (locality.length > 120) bad('locality', 'up to 120 characters');
    if (propertyType && !(PROPERTY_TYPES as readonly string[]).includes(propertyType)) {
      bad('property_type', `one of ${PROPERTY_TYPES.join(', ')}`);
    }
    let bedrooms: number | null = null;
    if (bedroomsText) {
      const n = Number(bedroomsText);
      if (!Number.isInteger(n) || n < 0 || n > 20) bad('bedrooms', 'a whole number from 0 to 20');
      else bedrooms = n;
    }
    let publicUrl: string | null = null;
    if (urlText) {
      publicUrl = urlText.length <= 500 ? cleanPublicUrl(urlText) : null;
      if (!publicUrl) bad('public_url', 'an http(s) web address without a password');
    }
    const key = [
      name.toLowerCase(),
      city.toLowerCase(),
      stayDate,
      capturedAt.toISOString(),
      source,
    ].join('|');
    const first = seen.get(key);
    if (first !== undefined)
      bad('stay_date', `same listing, night, capture time and source as row ${first}`);
    else seen.set(key, row);
    rows.push({
      row,
      name,
      city,
      stayDate,
      nightlyRate,
      currency,
      minStay,
      capturedAt,
      source,
      locality: locality || null,
      propertyType: propertyType || null,
      bedrooms,
      publicUrl,
    });
  });
  if (issues.length) return { ok: false, issues: issues.slice(0, 200) };
  return { ok: true, rows, ignoredColumns: header.filter((h) => h && !KNOWN.has(h)) };
}
