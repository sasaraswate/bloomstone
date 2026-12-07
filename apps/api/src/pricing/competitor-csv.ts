import { CsvError, parseCsv, restoreFormula } from '../common/csv.js';
import { normalizeDecimal } from '../common/decimal.js';

/**
 * Competitor rates CSV (playbook Prompt 9: "competitor rates imported manually or by CSV").
 * Rates are typed or exported by the user from sources they are allowed to use; Bloomstone
 * never fetches or scrapes OTA pages.
 */
export const COMPETITOR_COLUMNS = [
  'competitor_name',
  'city',
  'stay_date',
  'nightly_rate',
  'currency',
  'captured_on',
  'min_stay',
] as const;
const REQUIRED = ['competitor_name', 'city', 'stay_date', 'nightly_rate'] as const;
export const MAX_COMPETITOR_ROWS = 5000;

export interface CompetitorRow {
  name: string;
  city: string;
  stayDate: string;
  nightlyRate: string;
  currency: string;
  capturedOn: string;
  minStay: number | null;
}

export interface CsvIssue {
  row: number;
  column?: string;
  message: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: string) =>
  DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export function competitorTemplate(): string {
  return `${COMPETITOR_COLUMNS.join(',')}\r\nExample Homestay,Goa,2027-01-15,4500,INR,2027-01-02,2\r\n`;
}

/** Parse and validate the whole file; returns rows or every issue found (nothing is saved). */
export function parseCompetitorCsv(
  text: string,
  today: string,
): { ok: true; rows: CompetitorRow[] } | { ok: false; issues: CsvIssue[] } {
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
  const rows: CompetitorRow[] = [];
  records.slice(1).forEach((r, idx) => {
    const row = idx + 2;
    const bad = (column: string, message: string) => issues.push({ row, column, message });
    const name = col(r, 'competitor_name');
    const city = col(r, 'city');
    const stayDate = col(r, 'stay_date');
    const rate = col(r, 'nightly_rate').replace(/[₹,\s]/g, '');
    const currency = (col(r, 'currency') || 'INR').toUpperCase();
    const capturedOn = col(r, 'captured_on') || today;
    const minStayText = col(r, 'min_stay');
    if (!name || name.length > 120) bad('competitor_name', 'enter a name (up to 120 characters)');
    if (!city || city.length > 80) bad('city', 'enter the city (up to 80 characters)');
    if (!isDate(stayDate)) bad('stay_date', 'use YYYY-MM-DD');
    let nightlyRate = '';
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(rate) || Number(rate) <= 0) {
      bad('nightly_rate', 'enter an amount above zero, e.g. 4500');
    } else nightlyRate = normalizeDecimal(rate);
    if (!/^[A-Z]{3}$/.test(currency)) bad('currency', 'use a 3-letter code such as INR');
    if (!isDate(capturedOn)) bad('captured_on', 'use YYYY-MM-DD');
    else if (capturedOn > today) bad('captured_on', 'cannot be in the future');
    let minStay: number | null = null;
    if (minStayText) {
      const n = Number(minStayText);
      if (!Number.isInteger(n) || n < 1 || n > 30) bad('min_stay', 'a whole number from 1 to 30');
      else minStay = n;
    }
    rows.push({ name, city, stayDate, nightlyRate, currency, capturedOn, minStay });
  });
  return issues.length ? { ok: false, issues: issues.slice(0, 200) } : { ok: true, rows };
}
