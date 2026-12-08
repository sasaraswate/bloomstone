import { z } from 'zod';
import { paymentKind, paymentMethod } from '../db/schema/index.js';
import { money } from '../properties/schemas.js';

/** Optional free text: trimmed, '' becomes null (clears the field on update). */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

/** A real calendar date, YYYY-MM-DD (stay dates are local dates in the property's time zone). */
export const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'use the format YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'not a real date');

export const MAX_NIGHTS = 365;

export function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round(
    (Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * Guest details: only what operations need to run the stay (DPDP minimisation). No identity
 * documents, addresses, dates of birth or card data are collected.
 */
export const guestSchema = z
  .object({
    fullName: z.string().trim().min(2, 'at least 2 characters').max(120),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .transform((v) => (v === '' ? null : v))
      .pipe(z.email('not a valid email').nullable())
      .nullable()
      .optional(),
    phone: z
      .string()
      .trim()
      .max(20)
      .regex(/^(\+?[0-9][0-9 -]{5,18})?$/, 'digits, spaces or dashes, optionally starting with +')
      .transform((v) => (v === '' ? null : v.replace(/[ -]/g, '')))
      .nullable()
      .optional(),
    countryCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^([A-Z]{2})?$/, 'two-letter country code')
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .optional(),
  })
  .strict();
export type GuestInput = z.infer<typeof guestSchema>;

const percent = z.union([z.number(), z.string().trim()]).transform((v, ctx) => {
  const s = typeof v === 'number' ? String(v) : v;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s) || Number(s) > 100) {
    ctx.addIssue({ code: 'custom', message: 'a percentage from 0 to 100, up to 2 decimals' });
    return z.NEVER;
  }
  return s;
});

export const financialsSchema = z
  .object({
    /** Omit on create to use the unit's base rate × nights. */
    roomRevenue: money.optional(),
    cleaningFee: money.optional(),
    extraFees: money.optional(),
    discountAmount: money.optional(),
    /** Used when no tax lines are given. */
    taxAmount: money.optional(),
    taxLines: z
      .array(z.object({ name: z.string().trim().min(1).max(40), ratePercent: percent }).strict())
      .max(5)
      .optional(),
    otaCommission: money.optional(),
    paymentFees: money.optional(),
  })
  .strict();
export type FinancialsInput = z.infer<typeof financialsSchema>;

const channelKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,40}$/, 'unknown channel');
const externalId = z
  .string()
  .trim()
  .max(100, 'at most 100 characters')
  .regex(/^[\x21-\x7E ]*$/, 'letters, digits and punctuation only')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();
const count = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** Statuses a booking can be created in; later statuses are reached through transitions. */
export const CREATE_STATUSES = ['inquiry', 'pending', 'confirmed'] as const;

const datesInOrder = (v: { checkIn?: string; checkOut?: string }) =>
  !v.checkIn || !v.checkOut || v.checkOut > v.checkIn;
const DATES_MSG = { message: 'Check-out must be after check-in', path: ['checkOut'] };
const stayLength = (v: { checkIn?: string; checkOut?: string }) =>
  !v.checkIn || !v.checkOut || nightsBetween(v.checkIn, v.checkOut) <= MAX_NIGHTS;
const LENGTH_MSG = { message: `A stay can be at most ${MAX_NIGHTS} nights`, path: ['checkOut'] };

export const createBookingSchema = z
  .object({
    unitId: z.uuid(),
    checkIn: isoDate,
    checkOut: isoDate,
    adults: count(1, 50).default(1),
    children: count(0, 50).default(0),
    infants: count(0, 20).default(0),
    guest: guestSchema,
    channelKey: channelKey.default('manual'),
    externalBookingId: externalId,
    status: z.enum(CREATE_STATUSES).default('confirmed'),
    internalNotes: optText(5000),
    financials: financialsSchema.default({}),
    /** Book even though an imported calendar shows these nights as taken (user checked). */
    acceptExternalOverlap: z.boolean().default(false),
  })
  .strict()
  .refine(datesInOrder, DATES_MSG)
  .refine(stayLength, LENGTH_MSG);
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

export const updateBookingSchema = z
  .object({
    unitId: z.uuid(),
    checkIn: isoDate,
    checkOut: isoDate,
    adults: count(1, 50),
    children: count(0, 50),
    infants: count(0, 20),
    guest: guestSchema.partial(),
    channelKey,
    externalBookingId: externalId,
    internalNotes: optText(5000),
    financials: financialsSchema,
    acceptExternalOverlap: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update')
  .refine(datesInOrder, DATES_MSG)
  .refine(stayLength, LENGTH_MSG);
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>;

export const TRANSITION_TARGETS = [
  'pending',
  'confirmed',
  'checked_in',
  'checked_out',
  'no_show',
] as const;
export const statusChangeSchema = z
  // No free-text note: history is append-only, so it must never hold text that could name a
  // guest (a privacy erasure could not remove it). Use the booking's internal notes.
  .object({ status: z.enum(TRANSITION_TARGETS), acceptExternalOverlap: z.boolean().optional() })
  .strict();
export type StatusChangeInput = z.infer<typeof statusChangeSchema>;

export const cancelSchema = z
  .object({ reason: z.string().trim().min(3, 'give a short reason').max(500) })
  .strict();

export const paymentSchema = z
  .object({
    kind: z.enum(paymentKind.enumValues).default('payment'),
    method: z.enum(paymentMethod.enumValues),
    amount: money.refine((v) => v !== '0.00', 'must be more than 0'),
    paidAt: z.iso
      .datetime({ offset: true })
      .or(isoDate.transform((d) => `${d}T12:00:00+05:30`))
      .optional(),
    reference: optText(100),
    notes: optText(500),
  })
  .strict();
export type PaymentInput = z.infer<typeof paymentSchema>;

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

const statusList = z
  .string()
  .trim()
  .transform((v) => v.split(',').filter(Boolean))
  .pipe(z.array(z.enum(BOOKING_STATUSES)).max(7))
  .optional();

export const listBookingsSchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: statusList,
    propertyId: z.uuid().optional(),
    unitId: z.uuid().optional(),
    channel: channelKey.optional(),
    /** Stays overlapping [from, to); either may be omitted. */
    from: isoDate.optional(),
    to: isoDate.optional(),
    sort: z.enum(['check_in', '-check_in', '-created']).default('check_in'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine((v) => !v.from || !v.to || v.to > v.from, {
    message: '"to" must be after "from"',
    path: ['to'],
  });
export type ListBookingsQuery = z.infer<typeof listBookingsSchema>;
