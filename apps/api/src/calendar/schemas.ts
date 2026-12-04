import { z } from 'zod';
import { BOOKING_STATUSES, isoDate, nightsBetween } from '../bookings/schemas.js';

export const MAX_CALENDAR_DAYS = 62;
export const MAX_AVAILABILITY_NIGHTS = 366;
export const MAX_BLOCK_NIGHTS = 366;

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const range = (max: number) => (v: { from: string; to: string }) =>
  v.to > v.from && nightsBetween(v.from, v.to) <= max;

export const calendarQuerySchema = z
  .object({
    /** First day shown (inclusive). */
    from: isoDate,
    /** Day after the last day shown (exclusive). */
    to: isoDate,
    propertyId: z.uuid().optional(),
    unitId: z.uuid().optional(),
    channel: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{1,40}$/)
      .optional(),
    status: z
      .string()
      .trim()
      .transform((v) => v.split(',').filter(Boolean))
      .pipe(z.array(z.enum(BOOKING_STATUSES)).max(7))
      .optional(),
  })
  .refine(range(MAX_CALENDAR_DAYS), {
    message: `"to" must be after "from", at most ${MAX_CALENDAR_DAYS} days`,
    path: ['to'],
  });
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

export const availabilityQuerySchema = z
  .object({ unitId: z.uuid(), from: isoDate, to: isoDate })
  .refine(range(MAX_AVAILABILITY_NIGHTS), {
    message: `"to" must be after "from", at most ${MAX_AVAILABILITY_NIGHTS} nights`,
    path: ['to'],
  });
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

/** Blocks made by hand. External (iCal) blocks are created only by feed imports (Prompt 8). */
export const MANUAL_BLOCK_TYPES = ['owner', 'maintenance', 'hold'] as const;

export const createBlockSchema = z
  .object({
    unitId: z.uuid(),
    blockType: z.enum(MANUAL_BLOCK_TYPES),
    startDate: isoDate,
    endDate: isoDate,
    reason: optText(500),
  })
  .strict()
  .refine((v) => v.endDate > v.startDate, {
    message: 'The end date must be after the start date',
    path: ['endDate'],
  })
  .refine((v) => nightsBetween(v.startDate, v.endDate) <= MAX_BLOCK_NIGHTS, {
    message: `A block can be at most ${MAX_BLOCK_NIGHTS} nights`,
    path: ['endDate'],
  });
export type CreateBlockInput = z.infer<typeof createBlockSchema>;

export const updateBlockSchema = z
  .object({
    blockType: z.enum(MANUAL_BLOCK_TYPES),
    startDate: isoDate,
    endDate: isoDate,
    reason: optText(500),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateBlockInput = z.infer<typeof updateBlockSchema>;
