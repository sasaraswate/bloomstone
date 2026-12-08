import { z } from 'zod';

export const FEEDBACK_KINDS = ['idea', 'problem', 'praise', 'question'] as const;
export const FEEDBACK_STATUSES = ['new', 'reviewed', 'closed'] as const;

export const createFeedbackSchema = z
  .object({
    kind: z.enum(FEEDBACK_KINDS, { message: 'choose a type' }),
    rating: z.number().int().min(1).max(5).nullable().optional(),
    message: z
      .string()
      .trim()
      .min(1, 'tell us what happened or what you would like')
      .max(2000, 'at most 2000 characters'),
    // The page the user was on. Query strings and fragments are dropped.
    page: z
      .string()
      .max(500)
      .optional()
      .transform((v) => {
        const path = v?.split(/[?#]/)[0] ?? '';
        return /^\/[A-Za-z0-9/_[\]-]{0,199}$/.test(path) ? path : null;
      }),
  })
  .strict();
export type CreateFeedbackInput = z.infer<typeof createFeedbackSchema>;

export const listFeedbackSchema = z.object({
  status: z.enum(FEEDBACK_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type ListFeedbackQuery = z.infer<typeof listFeedbackSchema>;

export const triageFeedbackSchema = z
  .object({
    status: z.enum(FEEDBACK_STATUSES),
    teamNote: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();
export type TriageFeedbackInput = z.infer<typeof triageFeedbackSchema>;

export const metricsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});
