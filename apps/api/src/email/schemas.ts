import { z } from 'zod';
import { SMTP_PRESETS } from './smtp.js';

const noLineBreaks = (v: string) => !/[\r\n]/.test(v);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email('must be an email address'));
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(noLineBreaks, 'must be one line')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const updateEmailSettingsSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(Object.keys(SMTP_PRESETS) as [keyof typeof SMTP_PRESETS]),
    host: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, 'required')
      .max(253)
      .regex(/^[a-z0-9.-]+$|^\[?[0-9a-f:.]+\]?$/, 'must be a host name such as smtp.gmail.com'),
    port: z.coerce.number().int().min(1).max(65535),
    security: z.enum(['tls', 'starttls', 'none']),
    username: optional(254),
    /** Omit to keep the saved password; '' clears it. Never returned by the API. */
    password: z.string().max(512).refine(noLineBreaks, 'must be one line').optional(),
    fromEmail: email,
    fromName: optional(100),
    replyTo: email
      .nullable()
      .optional()
      .or(z.literal('').transform(() => null)),
  })
  .strict();
export type UpdateEmailSettingsInput = z.infer<typeof updateEmailSettingsSchema>;
