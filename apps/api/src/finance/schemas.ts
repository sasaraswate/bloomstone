import { z } from 'zod';
import { isoDate } from '../bookings/schemas.js';
import { money } from '../properties/schemas.js';

export const EXPENSE_CATEGORIES = [
  'rent',
  'utilities',
  'cleaning',
  'toiletries',
  'marketing',
  'maintenance',
  'commissions',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Rent / lease',
  utilities: 'Utilities',
  cleaning: 'Cleaning',
  toiletries: 'Toiletries and supplies',
  marketing: 'Marketing',
  maintenance: 'Maintenance and repairs',
  commissions: 'Other commissions',
  other: 'Other',
};

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const positive = money.refine((v) => v !== '0.00', 'must be more than 0');

export const createExpenseSchema = z
  .object({
    propertyId: z.uuid(),
    unitId: z.uuid().nullable().optional(),
    category: z.enum(EXPENSE_CATEGORIES),
    amount: positive,
    /** Defaults to the property's currency; any other value must equal it. */
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'use a 3-letter currency code')
      .optional(),
    expenseDate: isoDate,
    vendor: optionalText(120),
    notes: optionalText(1000),
    receiptRef: optionalText(200),
  })
  .strict();
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const updateExpenseSchema = createExpenseSchema
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;

const range = {
  from: isoDate,
  to: isoDate,
};

export const listExpensesSchema = z
  .object({
    ...range,
    propertyId: z.uuid().optional(),
    category: z.enum(EXPENSE_CATEGORIES).optional(),
    format: z.enum(['json', 'csv']).default('json'),
  })
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'must be on or after from' });
export type ListExpensesQuery = z.infer<typeof listExpensesSchema>;

/** Longest report period: a little over two years of days. */
export const MAX_REPORT_DAYS = 800;

export const reportQuerySchema = z
  .object({
    /** Inclusive first and last day (local dates). */
    ...range,
    propertyId: z.uuid().optional(),
    /** Report currency; defaults to the workspace currency. Other currencies are left out. */
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'use a 3-letter currency code')
      .optional(),
    groupBy: z.enum(['day', 'month']).default('month'),
  })
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'must be on or after from' })
  .refine(
    (v) =>
      (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 <
      MAX_REPORT_DAYS,
    { path: ['to'], message: `at most ${MAX_REPORT_DAYS} days per report` },
  );
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const REPORT_EXPORTS = [
  'series',
  'properties',
  'channels',
  'occupancy',
  'bookings',
] as const;
export type ReportExport = (typeof REPORT_EXPORTS)[number];
export const exportQuerySchema = z.object({ report: z.enum(REPORT_EXPORTS) });
