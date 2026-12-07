import { z } from 'zod';

export const planCodeSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, 'lowercase letters, digits, - and _ only');

export const changePlanSchema = z.object({
  planCode: planCodeSchema,
  interval: z.enum(['monthly', 'annual']).default('monthly'),
});
export type ChangePlanInput = z.infer<typeof changePlanSchema>;
