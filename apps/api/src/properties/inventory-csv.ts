import type { z } from 'zod';
import { CsvError, parseCsv, restoreFormula, toCsv } from '../common/csv.js';
import {
  createPropertySchema,
  createUnitSchema,
  type CreatePropertyInput,
  type CreateUnitInput,
} from './schemas.js';

/**
 * Inventory CSV format (docs/PROPERTIES.md): one row per unit, property columns repeated
 * on each row (or left blank after the first row of a property). A row with no unit
 * columns describes a property without units. Rows are matched by property_code and
 * unit_code: existing ones are updated, new ones created. Nothing is deleted or archived.
 */
export const PROPERTY_COLUMNS = [
  'property_code',
  'property_name',
  'address_line1',
  'address_line2',
  'city',
  'state',
  'country_code',
  'postal_code',
  'latitude',
  'longitude',
  'time_zone',
  'currency',
  'check_in_time',
  'check_out_time',
  'description',
  'house_rules',
  'property_amenities',
] as const;
export const UNIT_COLUMNS = [
  'unit_code',
  'unit_name',
  'unit_type',
  'bedrooms',
  'bathrooms',
  'max_guests',
  'base_rate',
  'min_rate',
  'max_rate',
  'unit_status',
  'unit_amenities',
] as const;
export const CSV_COLUMNS = [...PROPERTY_COLUMNS, ...UNIT_COLUMNS] as const;
export const REQUIRED_COLUMNS = [
  'property_code',
  'property_name',
  'city',
  'country_code',
  'time_zone',
  'currency',
] as const;

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

type Column = (typeof CSV_COLUMNS)[number];
type Row = Partial<Record<Column, string>>;

export interface ImportIssue {
  row: number; // CSV record number; the header is row 1
  column?: string;
  message: string;
}

export type PropertyImport = Omit<CreatePropertyInput, 'units' | 'code'> & {
  code: string;
  countryCode: string;
  currency: string;
  timeZone: string;
};
export interface PlannedProperty {
  row: number;
  input: PropertyImport;
  units: { row: number; input: CreateUnitInput }[];
}

const splitList = (v: string | undefined) =>
  (v ?? '')
    .split(/[;|]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

const PROPERTY_FIELD_COLUMN: Record<string, Column> = {
  code: 'property_code',
  name: 'property_name',
  addressLine1: 'address_line1',
  addressLine2: 'address_line2',
  city: 'city',
  state: 'state',
  countryCode: 'country_code',
  postalCode: 'postal_code',
  latitude: 'latitude',
  longitude: 'longitude',
  timeZone: 'time_zone',
  currency: 'currency',
  checkInTime: 'check_in_time',
  checkOutTime: 'check_out_time',
  description: 'description',
  houseRules: 'house_rules',
  amenityKeys: 'property_amenities',
};
const UNIT_FIELD_COLUMN: Record<string, Column> = {
  code: 'unit_code',
  name: 'unit_name',
  unitType: 'unit_type',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  maxGuests: 'max_guests',
  baseRate: 'base_rate',
  minRate: 'min_rate',
  maxRate: 'max_rate',
  status: 'unit_status',
  amenityKeys: 'unit_amenities',
};

function issuesOf(error: z.ZodError, row: number, map: Record<string, Column>): ImportIssue[] {
  return error.issues.map((i) => {
    const field = String(i.path[0] ?? '');
    return { row, column: map[field] ?? (field || undefined), message: i.message };
  });
}

const blankToUndefined = (v: string | undefined) => (v === undefined || v === '' ? undefined : v);

function propertyCandidate(r: Row) {
  const lat = blankToUndefined(r.latitude);
  const lng = blankToUndefined(r.longitude);
  return {
    code: r.property_code ?? '',
    name: r.property_name ?? '',
    addressLine1: r.address_line1 ?? '',
    addressLine2: r.address_line2 ?? '',
    city: r.city ?? '',
    state: r.state ?? '',
    countryCode: r.country_code ?? '',
    postalCode: r.postal_code ?? '',
    // Blank coordinates clear them (null); one without the other is an error.
    latitude: lat ?? (lng === undefined ? null : undefined),
    longitude: lng ?? (lat === undefined ? null : undefined),
    timeZone: r.time_zone ?? '',
    currency: r.currency ?? '',
    checkInTime: blankToUndefined(r.check_in_time),
    checkOutTime: blankToUndefined(r.check_out_time),
    description: r.description ?? '',
    houseRules: r.house_rules ?? '',
    amenityKeys: splitList(r.property_amenities),
  };
}

function unitCandidate(r: Row) {
  return {
    code: r.unit_code ?? '',
    name: r.unit_name ?? '',
    unitType: (r.unit_type ?? '').trim().toLowerCase(),
    bedrooms: blankToUndefined(r.bedrooms) ?? '',
    bathrooms: r.bathrooms ?? '',
    maxGuests: blankToUndefined(r.max_guests) ?? '',
    baseRate: r.base_rate ?? '',
    minRate: r.min_rate ?? '',
    maxRate: r.max_rate ?? '',
    status: blankToUndefined(r.unit_status?.trim().toLowerCase()),
    amenityKeys: splitList(r.unit_amenities),
  };
}

const hasAny = (r: Row, cols: readonly Column[]) => cols.some((c) => (r[c] ?? '').trim() !== '');

/** Parse and validate an inventory CSV. Returns a plan, or every problem found. */
export function planImport(
  text: string,
):
  { ok: true; properties: PlannedProperty[]; rows: number } | { ok: false; issues: ImportIssue[] } {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (e) {
    if (e instanceof CsvError) {
      return { ok: false, issues: [{ row: e.line, message: `Malformed CSV: ${e.message}` }] };
    }
    throw e;
  }
  if (records.length < 2) {
    return { ok: false, issues: [{ row: 1, message: 'The file has no data rows' }] };
  }
  const header = records[0]!.map((h) => h.trim().toLowerCase());
  const issues: ImportIssue[] = [];
  const known = new Set<string>(CSV_COLUMNS);
  header.forEach((h) => {
    if (!known.has(h)) issues.push({ row: 1, column: h, message: 'Unknown column' });
  });
  if (new Set(header).size !== header.length) {
    issues.push({ row: 1, message: 'A column appears more than once' });
  }
  for (const c of REQUIRED_COLUMNS) {
    if (!header.includes(c)) issues.push({ row: 1, column: c, message: 'Required column missing' });
  }
  if (records.length - 1 > MAX_IMPORT_ROWS) {
    issues.push({ row: 1, message: `At most ${MAX_IMPORT_ROWS} data rows per file` });
  }
  if (issues.length) return { ok: false, issues };

  const byCode = new Map<string, PlannedProperty & { raw: string; cells: Row }>();
  for (let i = 1; i < records.length; i++) {
    const rowNo = i + 1;
    const cells = records[i]!;
    if (cells.length > header.length) {
      issues.push({ row: rowNo, message: 'More values than columns' });
      continue;
    }
    const r: Row = {};
    header.forEach((h, j) => (r[h as Column] = restoreFormula(cells[j] ?? '').trim()));

    const pCode = (r.property_code ?? '').toUpperCase();
    if (!pCode) {
      issues.push({ row: rowNo, column: 'property_code', message: 'Required' });
      continue;
    }
    let planned = byCode.get(pCode);
    // After a property's first row, blank property cells repeat that row's values.
    if (planned) {
      for (const c of PROPERTY_COLUMNS) if (!r[c]) r[c] = planned.cells[c] ?? '';
    }
    const parsed = createPropertySchema.safeParse(propertyCandidate(r));
    if (!parsed.success) {
      issues.push(...issuesOf(parsed.error, rowNo, PROPERTY_FIELD_COLUMN));
      if (!planned) continue;
    } else {
      const { units: _u, ...input } = parsed.data;
      const raw = JSON.stringify(input);
      if (!planned) {
        planned = { row: rowNo, input: input as PropertyImport, units: [], raw, cells: { ...r } };
        byCode.set(pCode, planned);
      } else if (planned.raw !== raw) {
        issues.push({
          row: rowNo,
          column: 'property_code',
          message: `Property details differ from row ${planned.row} for the same property_code; repeat them exactly or leave them blank`,
        });
      }
    }

    if (!hasAny(r, UNIT_COLUMNS)) continue;
    const parsedUnit = createUnitSchema.safeParse(unitCandidate(r));
    if (!parsedUnit.success) {
      issues.push(...issuesOf(parsedUnit.error, rowNo, UNIT_FIELD_COLUMN));
      continue;
    }
    if (planned.units.some((u) => u.input.code === parsedUnit.data.code)) {
      issues.push({
        row: rowNo,
        column: 'unit_code',
        message: `Unit ${parsedUnit.data.code} appears more than once for ${pCode}`,
      });
      continue;
    }
    planned.units.push({ row: rowNo, input: parsedUnit.data });
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    rows: records.length - 1,
    properties: [...byCode.values()].map(({ raw: _raw, cells: _cells, ...p }) => p),
  };
}

export interface ExportProperty {
  code: string;
  name: string;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string;
  state: string | null;
  countryCode: string;
  postalCode: string | null;
  latitude: string | null;
  longitude: string | null;
  timeZone: string;
  currency: string;
  checkInTime: string;
  checkOutTime: string;
  description: string | null;
  houseRules: string | null;
  amenityKeys: string[];
  units: {
    code: string;
    name: string;
    unitType: string;
    bedrooms: number;
    bathrooms: string;
    maxGuests: number;
    baseRate: string;
    minRate: string;
    maxRate: string;
    status: string;
    amenityKeys: string[];
  }[];
}

const hhmm = (t: string) => t.slice(0, 5);

export function inventoryToCsv(list: readonly ExportProperty[]): string {
  const rows: (string | number | null)[][] = [[...CSV_COLUMNS]];
  for (const p of list) {
    const pCells = [
      p.code,
      p.name,
      p.addressLine1,
      p.addressLine2,
      p.city,
      p.state,
      p.countryCode,
      p.postalCode,
      p.latitude,
      p.longitude,
      p.timeZone,
      p.currency,
      hhmm(p.checkInTime),
      hhmm(p.checkOutTime),
      p.description,
      p.houseRules,
      p.amenityKeys.join(';'),
    ];
    if (p.units.length === 0) rows.push([...pCells, ...UNIT_COLUMNS.map(() => '')]);
    for (const u of p.units) {
      rows.push([
        ...pCells,
        u.code,
        u.name,
        u.unitType,
        u.bedrooms,
        u.bathrooms,
        u.maxGuests,
        u.baseRate,
        u.minRate,
        u.maxRate,
        u.status,
        u.amenityKeys.join(';'),
      ]);
    }
  }
  return toCsv(rows);
}
