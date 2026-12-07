import { z } from 'zod';
import { FEATURE_KEYS } from '../billing/entitlements.js';
import { planCodeSchema } from '../billing/schemas.js';
import { SUBSCRIPTION_STATUSES } from '../billing/standing.js';
import { normalizeDecimal } from '../common/decimal.js';

const limit = z.number().int().min(1).max(100_000).nullable();
const price = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'a non-negative amount with up to 2 decimals')
  .transform((v) => normalizeDecimal(v))
  .nullable();
const providerPlanRef = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{3,64}$/, 'a provider plan id such as plan_ABC123')
  .nullable();

// Fields without defaults, so a partial edit never resets what it does not mention.
const planFields = z.object({
  code: planCodeSchema,
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).nullable(),
  maxProperties: limit,
  maxUnits: limit,
  maxUsers: limit,
  monthlyPrice: price,
  annualPrice: price,
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  features: z.partialRecord(z.enum(FEATURE_KEYS as [string, ...string[]]), z.boolean()),
  providerPlanIds: z.object({
    razorpay: z
      .object({ monthly: providerPlanRef.optional(), annual: providerPlanRef.optional() })
      .optional(),
  }),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
});

export const planInputSchema = planFields.extend({
  description: planFields.shape.description.default(null),
  currency: planFields.shape.currency.default('INR'),
  features: planFields.shape.features.default({}),
  providerPlanIds: planFields.shape.providerPlanIds.default({}),
  isActive: planFields.shape.isActive.default(true),
  sortOrder: planFields.shape.sortOrder.default(0),
});
export type PlanInput = z.infer<typeof planInputSchema>;
export const updatePlanSchema = planFields.omit({ code: true }).partial();
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;

export const listTenantsSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum([...SUBSCRIPTION_STATUSES, 'read_only', 'all']).default('all'),
});
export type ListTenantsQuery = z.infer<typeof listTenantsSchema>;

const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

export const updateSubscriptionSchema = z
  .object({
    planCode: planCodeSchema.optional(),
    status: z.enum(SUBSCRIPTION_STATUSES).optional(),
    billingInterval: z.enum(['monthly', 'annual']).optional(),
    trialEndsAt: instant.nullable().optional(),
    currentPeriodEnd: instant.nullable().optional(),
    graceUntil: instant.nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    // Moving to a plan smaller than current usage is refused unless this is set. Nothing is
    // deleted either way; the workspace just cannot add more until it is under the limit.
    allowOverLimit: z.boolean().default(false),
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'allowOverLimit'), {
    message: 'Nothing to change',
  });
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;
