import { z } from 'zod';

export const POLL_INTERVALS = [15, 30, 60, 180, 360] as const;

const sourceKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,40}$/, 'choose a source');

const label = z
  .string()
  .trim()
  .max(80, 'at most 80 characters')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

const feedUrl = z
  .string()
  .trim()
  .min(8, 'paste the calendar link')
  .max(2000, 'this link is too long');

const interval = z.coerce
  .number()
  .int()
  .refine(
    (v) => (POLL_INTERVALS as readonly number[]).includes(v),
    'choose an interval from the list',
  );

export const createImportFeedSchema = z.object({
  unitId: z.uuid(),
  sourceKey,
  label,
  url: feedUrl,
  pollIntervalMinutes: interval.default(30),
});
export type CreateImportFeedInput = z.infer<typeof createImportFeedSchema>;

export const updateImportFeedSchema = z
  .object({
    label,
    url: feedUrl.optional(),
    pollIntervalMinutes: interval.optional(),
    paused: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to change');
export type UpdateImportFeedInput = z.infer<typeof updateImportFeedSchema>;

export const createExportFeedSchema = z.object({
  unitId: z.uuid(),
  /** The site that will read this link (its own imported blocks are not echoed back). */
  sourceKey: sourceKey.nullable().optional(),
  label,
});
export type CreateExportFeedInput = z.infer<typeof createExportFeedSchema>;
