import { z } from 'zod';
import { isoDate } from '../bookings/schemas.js';

export const RULE_TYPES = [
  'weekday_weekend',
  'season',
  'date_range',
  'event',
  'occupancy',
  'lead_time',
  'competitor',
  'min_stay',
  'gap_night',
] as const;
export const RESTRICTION_TYPES = ['min_stay', 'gap_night'] as const;
export const PRICING_MODES = ['manual', 'assisted', 'automated'] as const;
export const MAX_PRICING_DAYS = 186;

const decimal = z
  .string()
  .trim()
  .regex(/^-?\d{1,9}(\.\d{1,4})?$/, 'enter a number');
const money = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, 'enter an amount in rupees');
const weekdays = z.array(z.number().int().min(1).max(7)).max(7);
const monthDay = z
  .string()
  .regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'use MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`2024-${v}T00:00:00Z`)), 'not a real date');

/** Allowed condition keys per rule type (anything else is dropped). */
const CONDITIONS = {
  weekday_weekend: z.object({ weekdays: weekdays.min(1, 'choose at least one day') }),
  season: z.object({ from: monthDay, to: monthDay }),
  date_range: z.object({}),
  event: z.object({}),
  occupancy: z
    .object({ minPercent: z.number().min(0).max(100), maxPercent: z.number().min(0).max(100) })
    .refine((c) => c.minPercent <= c.maxPercent, 'the band must go from low to high'),
  lead_time: z
    .object({
      minDays: z.number().int().min(0).max(730).optional(),
      maxDays: z.number().int().min(0).max(730).optional(),
    })
    .refine((c) => c.minDays !== undefined || c.maxDays !== undefined, 'set a minimum or maximum')
    .refine(
      (c) => c.minDays === undefined || c.maxDays === undefined || c.minDays <= c.maxDays,
      'minimum days must not exceed maximum days',
    ),
  competitor: z.object({
    weightPercent: z.number().min(0).max(100).default(50),
    offsetPercent: z.number().min(-50).max(50).default(0),
    maxAgeDays: z.number().int().min(1).max(60).default(7),
    /** Fewest recent listings needed before the rule applies. */
    minSamples: z.number().int().min(1).max(20).default(1),
  }),
  min_stay: z.object({
    minNights: z.number().int().min(1).max(30),
    weekdays: weekdays.optional(),
  }),
  gap_night: z.object({ maxGapNights: z.number().int().min(1).max(7) }),
} satisfies Record<(typeof RULE_TYPES)[number], z.ZodType>;

const ruleFields = z.object({
  name: z.string().trim().min(1, 'give the rule a name').max(80),
  scope: z.enum(['tenant', 'property', 'unit']),
  propertyId: z.uuid().nullable().optional(),
  unitId: z.uuid().nullable().optional(),
  ruleType: z.enum(RULE_TYPES),
  priority: z.number().int().min(0).max(1000).default(100),
  adjustmentType: z.enum(['percent', 'fixed', 'set_price', 'restriction']),
  adjustmentValue: decimal.nullable().optional(),
  conditions: z.record(z.string(), z.unknown()).default({}),
  startDate: isoDate.nullable().optional(),
  endDate: isoDate.nullable().optional(),
  isActive: z.boolean().default(true),
});

type RuleFields = z.infer<typeof ruleFields>;

/** Cross-field checks shared by create and update (update validates the merged rule). */
export function checkRule(r: RuleFields, ctx: z.RefinementCtx) {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  const restriction = (RESTRICTION_TYPES as readonly string[]).includes(r.ruleType);
  if (restriction && r.adjustmentType !== 'restriction')
    issue('adjustmentType', 'this rule type is a restriction');
  if (!restriction && r.adjustmentType === 'restriction')
    issue('adjustmentType', 'choose percent, amount or set price');
  if (r.ruleType === 'competitor' && r.adjustmentType !== 'percent') {
    issue('adjustmentType', 'competitor rules use a maximum percentage');
  }
  if (!restriction) {
    if (r.adjustmentValue == null) issue('adjustmentValue', 'enter a value');
    else {
      const v = Number(r.adjustmentValue);
      if (r.adjustmentType === 'percent' && (v < -90 || v > 300))
        issue('adjustmentValue', 'between −90% and +300%');
      if (r.ruleType === 'competitor' && (v <= 0 || v > 100))
        issue('adjustmentValue', 'a maximum between 1% and 100%');
      if (r.adjustmentType === 'fixed' && Math.abs(v) > 100_000)
        issue('adjustmentValue', 'at most ₹1,00,000 either way');
      if (
        r.adjustmentType === 'set_price' &&
        (v <= 0 || !/^\d+(\.\d{1,2})?$/.test(r.adjustmentValue))
      ) {
        issue('adjustmentValue', 'enter a price in rupees');
      }
    }
  }
  if (r.scope === 'property' && !r.propertyId) issue('propertyId', 'choose a property');
  if (r.scope === 'unit' && !r.unitId) issue('unitId', 'choose a unit');
  if ((r.ruleType === 'date_range' || r.ruleType === 'event') && (!r.startDate || !r.endDate)) {
    issue('startDate', 'set the first and last night');
  }
  if (r.startDate && r.endDate && r.endDate < r.startDate)
    issue('endDate', 'must be on or after the first night');
  const cond = CONDITIONS[r.ruleType].safeParse(r.conditions);
  if (!cond.success) {
    for (const i of cond.error.issues) issue(['conditions', ...i.path].join('.'), i.message);
  }
}

/** Keep only the known condition keys, with defaults applied. */
export function cleanConditions(
  type: (typeof RULE_TYPES)[number],
  c: unknown,
): Record<string, unknown> {
  const r = CONDITIONS[type].safeParse(c ?? {});
  return r.success ? (r.data as Record<string, unknown>) : {};
}

export const createRuleSchema = ruleFields.superRefine(checkRule);
export type CreateRuleInput = z.infer<typeof createRuleSchema>;
/** Partial update: no defaults, so omitted fields keep their stored values. */
export const updateRuleSchema = z
  .object({
    ...ruleFields.shape,
    priority: z.number().int().min(0).max(1000),
    conditions: z.record(z.string(), z.unknown()),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to change');
export type UpdateRuleInput = z.infer<typeof updateRuleSchema>;

export const profileSchema = z
  .object({
    mode: z.enum(PRICING_MODES).optional(),
    roundingIncrement: money
      .refine((v) => Number(v) >= 1 && Number(v) <= 1000, 'between ₹1 and ₹1,000')
      .optional(),
    useCompetitorRates: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to change');
export type ProfileInput = z.infer<typeof profileSchema>;

export const calendarQuerySchema = z
  .object({ unitId: z.uuid(), from: isoDate, to: isoDate })
  .refine((v) => v.to > v.from, { path: ['to'], message: 'must be after from' })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= MAX_PRICING_DAYS, {
    path: ['to'],
    message: `at most ${MAX_PRICING_DAYS} days`,
  });
export type PricingCalendarQuery = z.infer<typeof calendarQuerySchema>;

export const quoteQuerySchema = z
  .object({ unitId: z.uuid(), checkIn: isoDate, checkOut: isoDate })
  .refine((v) => v.checkOut > v.checkIn, { path: ['checkOut'], message: 'must be after check-in' })
  .refine((v) => (Date.parse(v.checkOut) - Date.parse(v.checkIn)) / 86_400_000 <= 90, {
    path: ['checkOut'],
    message: 'at most 90 nights',
  });

export const historyQuerySchema = z.object({ unitId: z.uuid(), date: isoDate });

const action = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('set_price'),
    price: money,
    /** Last night the override applies to (inclusive); omit to keep it until removed. */
    expiresAfter: isoDate.nullable().optional(),
    reason: z.string().trim().max(200).nullable().optional(),
  }),
  z.object({ type: z.literal('clear_override') }),
  z.object({ type: z.literal('approve') }),
  z.object({ type: z.literal('min_stay'), minNights: z.number().int().min(1).max(30).nullable() }),
]);

export const changeSchema = z.object({
  unitId: z.uuid(),
  dates: z
    .array(isoDate)
    .min(1, 'select at least one night')
    .max(MAX_PRICING_DAYS)
    .transform((d) => [...new Set(d)].sort()),
  action,
});
export type ChangeInput = z.infer<typeof changeSchema>;

export const applySchema = changeSchema.and(
  z.object({
    /** What the preview showed; the change is refused if the result would differ. */
    expected: z
      .array(z.object({ date: isoDate, price: money, minStay: z.number().int().nullable() }))
      .max(MAX_PRICING_DAYS),
  }),
);
export type ApplyInput = z.infer<typeof applySchema>;
