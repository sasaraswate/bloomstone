import { z } from 'zod';
import { isoDate } from '../bookings/schemas.js';
import { cleanPublicUrl, isCurrency, PROPERTY_TYPES } from './competitor-csv.js';

const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();
const coord = (limit: number) =>
  z
    .string()
    .trim()
    .regex(/^-?\d{1,3}(\.\d{1,6})?$/, 'up to 6 decimal places')
    .refine((v) => Math.abs(Number(v)) <= limit, `between −${limit} and ${limit}`)
    .nullable()
    .optional();

const competitorFields = z.object({
  name: text(120).min(1, 'enter a name'),
  publicUrl: z
    .string()
    .trim()
    .max(500)
    .transform((v, ctx) => {
      if (!v) return null;
      const u = cleanPublicUrl(v);
      if (!u)
        ctx.addIssue({ code: 'custom', message: 'an http(s) web address without a password' });
      return u;
    })
    .nullable()
    .optional(),
  city: text(80).min(1, 'enter the city'),
  locality: optText(120),
  latitude: coord(90),
  longitude: coord(180),
  propertyType: z.enum(PROPERTY_TYPES).nullable().optional(),
  bedrooms: z.number().int().min(0).max(20).nullable().optional(),
  notes: optText(1000),
  isActive: z.boolean().optional(),
});

export const createCompetitorSchema = competitorFields.refine(
  (v) => (v.latitude == null) === (v.longitude == null),
  { path: ['longitude'], message: 'enter both latitude and longitude, or neither' },
);
export type CreateCompetitorInput = z.infer<typeof createCompetitorSchema>;
export const updateCompetitorSchema = competitorFields
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to change');
export type UpdateCompetitorInput = z.infer<typeof updateCompetitorSchema>;

export const listCompetitorsSchema = z.object({
  city: z.string().trim().max(80).optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
});

/** Manual entry: one rate for one night or a range of nights. */
export const manualRatesSchema = z
  .object({
    from: isoDate,
    to: isoDate.optional(),
    nightlyRate: z
      .string()
      .trim()
      .regex(/^\d{1,9}(\.\d{1,2})?$/, { message: 'enter an amount, e.g. 4500', abort: true })
      .refine((v) => Number(v) > 0, 'must be above zero'),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .refine((c) => /^[A-Z]{3}$/.test(c) && isCurrency(c), 'use an ISO currency code such as INR')
      .default('INR'),
    minStay: z.number().int().min(1).max(30).nullable().optional(),
    capturedAt: z.iso.datetime({ offset: true }).optional(),
    source: text(120).min(1, 'say where the rate came from'),
  })
  .refine((v) => !v.to || v.to >= v.from, { path: ['to'], message: 'must be on or after from' })
  .refine((v) => !v.to || (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < 62, {
    path: ['to'],
    message: 'at most 62 nights at once',
  });
export type ManualRatesInput = z.infer<typeof manualRatesSchema>;

export const ratesQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });

export const comparisonQuerySchema = z
  .object({
    propertyId: z.uuid(),
    unitId: z.uuid().optional(),
    from: isoDate,
    to: isoDate,
    bedrooms: z.coerce.number().int().min(0).max(20).optional(),
  })
  .refine((v) => v.to > v.from, { path: ['to'], message: 'must be after from' })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 92, {
    path: ['to'],
    message: 'at most 92 days',
  });
export type ComparisonQuery = z.infer<typeof comparisonQuerySchema>;
