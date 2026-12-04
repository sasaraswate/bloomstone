import { z } from 'zod';
import { compareDecimal, normalizeDecimal } from '../common/decimal.js';
import { unitStatus, unitType } from '../db/schema/index.js';
import { countryCode, currencyCode, timeZone } from '../tenancy/schemas.js';

/** Optional free text: trimmed, '' becomes null (clears the field on update). */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const CODE_RE = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;
export const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(CODE_RE, 'letters, digits, dot, dash or underscore; up to 32 characters');

/** Fixed-point number accepted as a JSON number or string, returned as a normalised string. */
const decimal = (opts: { scale: number; min: number; max: number; label: string }) =>
  z.union([z.number(), z.string().trim()]).transform((v, ctx) => {
    const s = typeof v === 'number' ? String(v) : v;
    if (!new RegExp(`^-?\\d{1,10}(\\.\\d{1,${opts.scale}})?$`).test(s)) {
      ctx.addIssue({
        code: 'custom',
        message: `must be a number with at most ${opts.scale} decimal places`,
      });
      return z.NEVER;
    }
    const n = Number(s);
    if (n < opts.min || n > opts.max) {
      ctx.addIssue({
        code: 'custom',
        message: `${opts.label} must be between ${opts.min} and ${opts.max}`,
      });
      return z.NEVER;
    }
    return normalizeDecimal(s, opts.scale);
  });

export const money = decimal({ scale: 2, min: 0, max: 99_999_999, label: 'amount' });
const latitude = decimal({ scale: 6, min: -90, max: 90, label: 'latitude' });
const longitude = decimal({ scale: 6, min: -180, max: 180, label: 'longitude' });
const bathrooms = decimal({ scale: 1, min: 0, max: 50, label: 'bathrooms' }).refine(
  (v) => v.endsWith('.0') || v.endsWith('.5'),
  'use whole or half bathrooms (e.g. 1.5)',
);
const localTime = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a 24-hour time like 14:00');

export const amenityKeys = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{1,40}$/, 'invalid amenity'),
  )
  .max(60)
  .transform((keys) => [...new Set(keys)]);

const propertyFields = {
  name: z.string().trim().min(2, 'at least 2 characters').max(120),
  code,
  description: optText(5000),
  addressLine1: optText(200),
  addressLine2: optText(200),
  city: z.string().trim().min(1, 'required').max(100),
  state: optText(100),
  countryCode,
  postalCode: z
    .string()
    .trim()
    .max(20)
    .regex(/^[A-Za-z0-9 -]*$/, 'letters, digits, spaces or dashes only')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  latitude: latitude.nullable().optional(),
  longitude: longitude.nullable().optional(),
  timeZone,
  currency: currencyCode,
  checkInTime: localTime,
  checkOutTime: localTime,
  houseRules: optText(5000),
  amenityKeys,
};

const coordinatesTogether = (v: { latitude?: unknown; longitude?: unknown }) =>
  (v.latitude === undefined) === (v.longitude === undefined) &&
  (v.latitude === null) === (v.longitude === null);
const COORDS_MSG = {
  message: 'latitude and longitude must be given together',
  path: ['longitude'],
};

export const UNIT_TYPES = unitType.enumValues;
export const UNIT_STATUSES = unitStatus.enumValues;

const unitFields = {
  name: z.string().trim().min(1, 'required').max(120),
  code,
  unitType: z.enum(UNIT_TYPES),
  bedrooms: z.coerce.number().int('whole number').min(0).max(50),
  bathrooms,
  maxGuests: z.coerce.number().int('whole number').min(1).max(100),
  baseRate: money,
  minRate: money,
  maxRate: money,
  status: z.enum(['active', 'inactive']),
  amenityKeys,
};

export function ratesInOrder(v: { minRate: string; baseRate: string; maxRate: string }) {
  return compareDecimal(v.minRate, v.baseRate) <= 0 && compareDecimal(v.baseRate, v.maxRate) <= 0;
}
export const RATES_MSG = {
  message: 'rates must satisfy minimum ≤ base ≤ maximum',
  path: ['baseRate'],
};

export const createUnitSchema = z
  .object({
    ...unitFields,
    status: unitFields.status.default('active'),
    amenityKeys: amenityKeys.default([]),
  })
  .strict()
  .refine(ratesInOrder, RATES_MSG);
export type CreateUnitInput = z.infer<typeof createUnitSchema>;

export const createUnitsSchema = z
  .object({ units: z.array(createUnitSchema).min(1).max(200) })
  .strict();

export const updateUnitSchema = z
  .object(unitFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;

export const createPropertySchema = z
  .object({
    ...propertyFields,
    code: code.optional(),
    // Defaults to the workspace settings when omitted.
    countryCode: countryCode.optional(),
    currency: currencyCode.optional(),
    timeZone: timeZone.optional(),
    checkInTime: localTime.default('14:00'),
    checkOutTime: localTime.default('11:00'),
    amenityKeys: amenityKeys.default([]),
    /** Guided setup: create the property and its units in one step. */
    units: z.array(createUnitSchema).max(200).default([]),
  })
  .strict()
  .refine(coordinatesTogether, COORDS_MSG);
export type CreatePropertyInput = z.infer<typeof createPropertySchema>;

export const updatePropertySchema = z
  .object(propertyFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update')
  .refine(coordinatesTogether, COORDS_MSG);
export type UpdatePropertyInput = z.infer<typeof updatePropertySchema>;

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(20);
const search = z.string().trim().max(100).optional();

export const listPropertiesSchema = z.object({
  q: search,
  status: z.enum(['active', 'archived', 'all']).default('active'),
  city: z.string().trim().max(100).optional(),
  page,
  pageSize,
});
export type ListPropertiesQuery = z.infer<typeof listPropertiesSchema>;

export const listUnitsSchema = z.object({
  q: search,
  propertyId: z.uuid().optional(),
  status: z.enum(['active', 'inactive', 'archived', 'current', 'all']).default('current'),
  unitType: z.enum(UNIT_TYPES).optional(),
  page,
  pageSize,
});
export type ListUnitsQuery = z.infer<typeof listUnitsSchema>;

export const createPhotoSchema = z
  .object({
    unitId: z.uuid().nullable().optional(),
    caption: optText(200),
    sortOrder: z.coerce.number().int().min(0).max(1000).default(0),
  })
  .strict();
export type CreatePhotoInput = z.infer<typeof createPhotoSchema>;

export const updatePhotoSchema = z
  .object({
    caption: optText(200),
    sortOrder: z.coerce.number().int().min(0).max(1000),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');

export const createAmenitySchema = z
  .object({
    label: z.string().trim().min(2).max(60),
    category: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z_]{2,30}$/, 'lowercase letters or underscore')
      .default('general'),
  })
  .strict();

export const importOptionsSchema = z.object({
  dryRun: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
});
