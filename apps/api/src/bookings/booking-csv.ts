import { z } from 'zod';
import { CsvError, parseCsv, restoreFormula, toCsv } from '../common/csv.js';
import { money } from '../properties/schemas.js';
import { guestSchema, isoDate, MAX_NIGHTS, nightsBetween } from './schemas.js';

/**
 * Existing-booking CSV import (docs/BOOKINGS.md#importing-existing-bookings; pilot defect
 * D-01). One row per booking. Used to bring a business's current and past reservations in
 * when it starts using Bloomstone, so the calendar, reports and housekeeping are complete.
 *
 * Rows are matched to units by property_code + unit_code. A row whose channel + external
 * booking id already exists, or (without an id) whose unit, dates and guest name match an
 * existing booking, is reported as unchanged, so importing the same file twice is safe.
 * The import is all-or-nothing: if any row has a problem nothing is saved, and every
 * problem is listed with its row number.
 */
export const BOOKING_COLUMNS = [
  'property_code',
  'unit_code',
  'check_in',
  'check_out',
  'status',
  'guest_name',
  'guest_email',
  'guest_phone',
  'guest_country',
  'adults',
  'children',
  'infants',
  'channel',
  'external_booking_id',
  'room_revenue',
  'cleaning_fee',
  'extra_fees',
  'discount_amount',
  'tax_amount',
  'ota_commission',
  'payment_fees',
  'internal_notes',
] as const;
type Column = (typeof BOOKING_COLUMNS)[number];
export const REQUIRED_BOOKING_COLUMNS = [
  'property_code',
  'unit_code',
  'check_in',
  'check_out',
  'guest_name',
] as const;

/**
 * Statuses a booking can be imported in. Past stays come in as checked_out, a stay in
 * progress as checked_in. Cancelled bookings are not imported (they hold no nights and
 * would only add guest data to keep).
 */
export const IMPORT_STATUSES = [
  'confirmed',
  'pending',
  'inquiry',
  'checked_in',
  'checked_out',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const MAX_BOOKING_IMPORT_ROWS = 2000;

export interface BookingImportIssue {
  row: number; // CSV record number; the header is row 1
  column?: string;
  message: string;
}

const count = (min: number, max: number, dflt: number) =>
  z
    .string()
    .transform((v) => (v === '' ? String(dflt) : v))
    .pipe(z.string().regex(/^\d+$/, 'a whole number'))
    .transform(Number)
    .pipe(z.number().int().min(min, `at least ${min}`).max(max, `at most ${max}`));
const optMoney = z.string().transform((v, ctx): string | undefined => {
  if (v === '') return undefined;
  const r = money.safeParse(v.replace(/,/g, ''));
  if (!r.success) {
    ctx.addIssue({ code: 'custom', message: r.error.issues[0]?.message ?? 'enter an amount' });
    return z.NEVER;
  }
  return r.data;
});
const optText = (max: number) =>
  z
    .string()
    .max(max, `at most ${max} characters`)
    .transform((v) => (v === '' ? null : v));

const rowSchema = z
  .object({
    property_code: z
      .string()
      .min(1, 'Required')
      .transform((v) => v.toUpperCase()),
    unit_code: z
      .string()
      .min(1, 'Required')
      .transform((v) => v.toUpperCase()),
    check_in: isoDate,
    check_out: isoDate,
    status: z
      .string()
      .transform((v) => (v === '' ? 'confirmed' : v.toLowerCase().replace(/[\s-]+/g, '_')))
      .pipe(
        z.enum(IMPORT_STATUSES, {
          message: `one of ${IMPORT_STATUSES.join(', ')} (cancelled bookings are not imported)`,
        }),
      ),
    guest_name: z.string(),
    guest_email: z.string(),
    guest_phone: z.string(),
    guest_country: z.string(),
    adults: count(1, 50, 1),
    children: count(0, 50, 0),
    infants: count(0, 20, 0),
    channel: z
      .string()
      .transform((v) => (v === '' ? 'manual' : v.toLowerCase().replace(/[\s.-]+/g, '_')))
      .pipe(z.string().regex(/^[a-z0-9_]{1,40}$/, 'unknown channel')),
    external_booking_id: z
      .string()
      .max(100, 'at most 100 characters')
      .regex(/^[\x21-\x7E ]*$/, 'letters, digits and punctuation only')
      .transform((v) => (v === '' ? null : v)),
    room_revenue: optMoney,
    cleaning_fee: optMoney,
    extra_fees: optMoney,
    discount_amount: optMoney,
    tax_amount: optMoney,
    ota_commission: optMoney,
    payment_fees: optMoney,
    internal_notes: optText(5000),
  })
  .refine((r) => r.check_out > r.check_in, {
    path: ['check_out'],
    message: 'must be after check-in',
  })
  .refine((r) => nightsBetween(r.check_in, r.check_out) <= MAX_NIGHTS, {
    path: ['check_out'],
    message: `a stay can be at most ${MAX_NIGHTS} nights`,
  });

export interface PlannedBooking {
  row: number;
  propertyCode: string;
  unitCode: string;
  checkIn: string;
  checkOut: string;
  status: ImportStatus;
  guest: z.infer<typeof guestSchema>;
  adults: number;
  children: number;
  infants: number;
  channelKey: string;
  externalBookingId: string | null;
  financials: {
    roomRevenue?: string;
    cleaningFee?: string;
    extraFees?: string;
    discountAmount?: string;
    taxAmount?: string;
    otaCommission?: string;
    paymentFees?: string;
  };
  internalNotes: string | null;
}

const GUEST_COLUMNS: Record<string, Column> = {
  fullName: 'guest_name',
  email: 'guest_email',
  phone: 'guest_phone',
  countryCode: 'guest_country',
};

/** Parse and validate the file; database checks (units, overlaps, duplicates) come later. */
export function planBookingImport(
  text: string,
): { ok: true; bookings: PlannedBooking[] } | { ok: false; issues: BookingImportIssue[] } {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (e) {
    if (e instanceof CsvError) {
      return { ok: false, issues: [{ row: e.line, message: `Malformed CSV: ${e.message}` }] };
    }
    throw e;
  }
  records = records.filter((r) => r.some((c) => c.trim() !== ''));
  if (records.length < 2) {
    return { ok: false, issues: [{ row: 1, message: 'The file has no data rows' }] };
  }
  const header = records[0]!.map((h) => h.trim().toLowerCase());
  const issues: BookingImportIssue[] = [];
  const known = new Set<string>(BOOKING_COLUMNS);
  header.forEach((h) => {
    if (!known.has(h)) issues.push({ row: 1, column: h, message: 'Unknown column' });
  });
  if (new Set(header).size !== header.length) {
    issues.push({ row: 1, message: 'A column appears more than once' });
  }
  for (const c of REQUIRED_BOOKING_COLUMNS) {
    if (!header.includes(c)) issues.push({ row: 1, column: c, message: 'Required column missing' });
  }
  if (records.length - 1 > MAX_BOOKING_IMPORT_ROWS) {
    issues.push({ row: 1, message: `At most ${MAX_BOOKING_IMPORT_ROWS} data rows per file` });
  }
  if (issues.length) return { ok: false, issues };

  const planned: PlannedBooking[] = [];
  for (let i = 1; i < records.length; i++) {
    const rowNo = i + 1;
    const cells = records[i]!;
    if (cells.length > header.length) {
      issues.push({ row: rowNo, message: 'More values than columns' });
      continue;
    }
    const raw = Object.fromEntries(BOOKING_COLUMNS.map((c) => [c, ''])) as Record<Column, string>;
    header.forEach((h, j) => (raw[h as Column] = restoreFormula(cells[j] ?? '').trim()));
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) {
      for (const iss of parsed.error.issues) {
        issues.push({ row: rowNo, column: String(iss.path[0] ?? ''), message: iss.message });
      }
      continue;
    }
    const r = parsed.data;
    const guest = guestSchema.safeParse({
      fullName: r.guest_name,
      email: r.guest_email,
      phone: r.guest_phone,
      countryCode: r.guest_country,
    });
    if (!guest.success) {
      for (const iss of guest.error.issues) {
        const f = String(iss.path[0] ?? '');
        issues.push({ row: rowNo, column: GUEST_COLUMNS[f] ?? f, message: iss.message });
      }
      continue;
    }
    planned.push({
      row: rowNo,
      propertyCode: r.property_code,
      unitCode: r.unit_code,
      checkIn: r.check_in,
      checkOut: r.check_out,
      status: r.status,
      guest: guest.data,
      adults: r.adults,
      children: r.children,
      infants: r.infants,
      channelKey: r.channel,
      externalBookingId: r.external_booking_id,
      financials: {
        roomRevenue: r.room_revenue,
        cleaningFee: r.cleaning_fee,
        extraFees: r.extra_fees,
        discountAmount: r.discount_amount,
        taxAmount: r.tax_amount,
        otaCommission: r.ota_commission,
        paymentFees: r.payment_fees,
      },
      internalNotes: r.internal_notes,
    });
  }
  if (issues.length) return { ok: false, issues };
  return { ok: true, bookings: planned };
}

/** A template with the header and two example rows (clearly fictional). */
export function bookingImportTemplate(): string {
  const example = (over: Partial<Record<Column, string>>) =>
    BOOKING_COLUMNS.map((c) => over[c] ?? '');
  return toCsv([
    [...BOOKING_COLUMNS],
    example({
      property_code: 'GOA',
      unit_code: 'G-101',
      check_in: '2027-01-10',
      check_out: '2027-01-13',
      status: 'confirmed',
      guest_name: 'Example Guest',
      adults: '2',
      channel: 'airbnb',
      external_booking_id: 'HMEXAMPLE1',
      room_revenue: '12000',
      cleaning_fee: '500',
      tax_amount: '1500',
      ota_commission: '1800',
    }),
    example({
      property_code: 'GOA',
      unit_code: 'G-102',
      check_in: '2026-11-02',
      check_out: '2026-11-04',
      status: 'checked_out',
      guest_name: 'Example Guest Two',
      adults: '1',
      channel: 'direct',
      room_revenue: '8000',
    }),
  ]);
}
