/** Shapes of the properties API (apps/api/src/properties) and pure helpers for the UI. */
export const UNIT_TYPES = [
  'studio',
  '1bhk',
  '2bhk',
  '3bhk',
  '4bhk_plus',
  'villa',
  'room',
  'other',
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

export const UNIT_TYPE_LABELS: Record<UnitType, string> = {
  studio: 'Studio',
  '1bhk': '1 BHK',
  '2bhk': '2 BHK',
  '3bhk': '3 BHK',
  '4bhk_plus': '4+ BHK',
  villa: 'Villa',
  room: 'Room',
  other: 'Other',
};

/** Sensible starting values per unit type for the guided setup. */
export const UNIT_TYPE_DEFAULTS: Record<
  UnitType,
  { bedrooms: number; bathrooms: string; maxGuests: number }
> = {
  studio: { bedrooms: 0, bathrooms: '1', maxGuests: 2 },
  '1bhk': { bedrooms: 1, bathrooms: '1', maxGuests: 3 },
  '2bhk': { bedrooms: 2, bathrooms: '2', maxGuests: 5 },
  '3bhk': { bedrooms: 3, bathrooms: '3', maxGuests: 7 },
  '4bhk_plus': { bedrooms: 4, bathrooms: '4', maxGuests: 10 },
  villa: { bedrooms: 3, bathrooms: '3', maxGuests: 8 },
  room: { bedrooms: 1, bathrooms: '1', maxGuests: 2 },
  other: { bedrooms: 1, bathrooms: '1', maxGuests: 2 },
};

export interface Amenity {
  key: string;
  label: string;
  category: string;
}

export interface Unit {
  id: string;
  propertyId: string;
  name: string;
  code: string;
  unitType: UnitType;
  bedrooms: number;
  bathrooms: string;
  maxGuests: number;
  baseRate: string;
  minRate: string;
  maxRate: string;
  status: 'active' | 'inactive' | 'archived';
  isDemo: boolean;
  amenityKeys: string[];
}

export interface Photo {
  id: string;
  unitId: string | null;
  caption: string | null;
  sortOrder: number;
  storageKey: string | null;
  placeholder: boolean;
}

export interface PropertyFields {
  name: string;
  code: string;
  description: string | null;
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
  houseRules: string | null;
}

export interface PropertySummaryRow extends PropertyFields {
  id: string;
  status: 'active' | 'archived';
  isDemo: boolean;
  unitCount: number;
  photoCount: number;
}

export interface PropertyDetail extends PropertyFields {
  id: string;
  status: 'active' | 'archived';
  archivedAt: string | null;
  isDemo: boolean;
  amenityKeys: string[];
  units: Unit[];
  photos: Photo[];
  createdAt: string;
  updatedAt: string;
}

export interface PropertyList {
  items: PropertySummaryRow[];
  total: number;
  page: number;
  pageSize: number;
  cities: string[];
}

export interface InventorySummary {
  properties: { active: number; archived: number };
  units: {
    active: number;
    inactive: number;
    archived: number;
    bedrooms: number;
    maxGuests: number;
    byType: { unitType: UnitType; count: number }[];
  };
}

export interface HistoryItem {
  id: string;
  action: string;
  entityType: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
  actorName: string | null;
}

export interface ImportResult {
  ok: boolean;
  dryRun: boolean;
  /** Inventory: the number of rows. Bookings: one entry per row (the count is summary.rows). */
  rows?: number | unknown[];
  summary?: Record<string, number>;
  issues?: { row: number; column?: string; message: string }[];
  /** Rows that import but deserve a look (bookings). */
  warnings?: { row: number; column?: string; message: string }[];
}

/** A unit as edited in forms before it is saved. */
export interface UnitDraft {
  code: string;
  name: string;
  unitType: UnitType;
  bedrooms: number;
  bathrooms: string;
  maxGuests: number;
  baseRate: string;
  minRate: string;
  maxRate: string;
}

export interface UnitBatch {
  count: number;
  codePrefix: string;
  startNumber: number;
  namePrefix: string;
  unitType: UnitType;
  bedrooms: number;
  bathrooms: string;
  maxGuests: number;
  baseRate: string;
  minRate: string;
  maxRate: string;
}

export const MAX_UNITS_PER_BATCH = 200;

/**
 * Generate a run of similar units, e.g. 8 × 1BHK coded D-101…D-108. Codes that already
 * exist (`taken`) are skipped so the batch can be appended to existing units.
 */
export function generateUnits(batch: UnitBatch, taken: readonly string[] = []): UnitDraft[] {
  const count = Math.max(0, Math.min(MAX_UNITS_PER_BATCH, Math.floor(batch.count)));
  const used = new Set(taken.map((c) => c.toUpperCase()));
  const out: UnitDraft[] = [];
  const prefix = batch.codePrefix.trim().toUpperCase();
  let n = Math.max(0, Math.floor(batch.startNumber));
  while (out.length < count && n < batch.startNumber + count + used.size + 1000) {
    const code = `${prefix}${n}`;
    n += 1;
    if (used.has(code)) continue;
    used.add(code);
    out.push({
      code,
      name: `${batch.namePrefix.trim() || 'Unit'} ${code}`.trim(),
      unitType: batch.unitType,
      bedrooms: batch.bedrooms,
      bathrooms: batch.bathrooms,
      maxGuests: batch.maxGuests,
      baseRate: batch.baseRate,
      minRate: batch.minRate,
      maxRate: batch.maxRate,
    });
  }
  return out;
}

/** Client-side check mirroring the API rule min ≤ base ≤ max (exact decimal compare). */
export function ratesInOrder(min: string, base: string, max: string): boolean {
  const re = /^\d+(\.\d{1,2})?$/;
  if (![min, base, max].every((v) => re.test(v.trim()))) return false;
  const cents = (v: string) => {
    const [w, f = ''] = v.trim().split('.');
    return BigInt(w! + f.padEnd(2, '0'));
  };
  return cents(min) <= cents(base) && cents(base) <= cents(max);
}

/** Query string for the properties list, dropping defaults so URLs stay short. */
export function listQuery(params: {
  q?: string;
  status?: string;
  city?: string;
  page?: number;
}): string {
  const s = new URLSearchParams();
  if (params.q) s.set('q', params.q);
  if (params.status && params.status !== 'active') s.set('status', params.status);
  if (params.city) s.set('city', params.city);
  if (params.page && params.page > 1) s.set('page', String(params.page));
  const out = s.toString();
  return out ? `?${out}` : '';
}

export function formatMoney(amount: string, currency: string, locale = 'en-IN'): string {
  if (!/^-?\d+(\.\d{1,2})?$/.test(amount)) return amount;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: amount.endsWith('.00') ? 0 : 2,
    }).format(amount as unknown as number);
  } catch {
    return `${currency} ${amount}`;
  }
}

const ACTION_LABELS: Record<string, string> = {
  'property.created': 'Property created',
  'property.updated': 'Property edited',
  'property.archived': 'Property archived',
  'property.restored': 'Property restored',
  'unit.created': 'Unit added',
  'unit.updated': 'Unit edited',
  'unit.archived': 'Unit archived',
  'unit.restored': 'Unit restored',
  'photo.added': 'Photo added',
  'photo.updated': 'Photo edited',
  'photo.removed': 'Photo removed',
};

/** One-line description of an audit entry, e.g. "Unit edited (D-101): baseRate, status". */
export function describeHistory(item: HistoryItem): string {
  const label = ACTION_LABELS[item.action] ?? item.action;
  const code = (item.after?.code ?? item.before?.code) as string | undefined;
  const fields =
    item.action.endsWith('.updated') && item.after
      ? Object.keys(item.after).filter((k) => !['propertyId', 'code'].includes(k))
      : [];
  return `${label}${code && item.entityType === 'unit' ? ` (${code})` : ''}${
    fields.length ? `: ${fields.join(', ')}` : ''
  }`;
}
