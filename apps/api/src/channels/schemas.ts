import { z } from 'zod';

export const JOB_TYPES = [
  'test_connection',
  'import_listings',
  'import_reservations',
  'push_availability',
  'push_rates',
  'push_restrictions',
  'process_webhook',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

/** Jobs a person can start from the Channels page (webhook processing is automatic). */
export const USER_JOB_TYPES = JOB_TYPES.filter((t) => t !== 'process_webhook');

export const JOB_LABELS: Record<JobType, string> = {
  test_connection: 'Test connection',
  import_listings: 'Import listings',
  import_reservations: 'Import reservations',
  push_availability: 'Send availability',
  push_rates: 'Send rates',
  push_restrictions: 'Send restrictions',
  process_webhook: 'Process webhook',
};

/** How far ahead availability, rates and restrictions are sent. */
export const PUSH_DAYS = 180;

const name = z.string().trim().min(1, 'enter a name').max(80);

export const createAccountSchema = z
  .object({
    channelKey: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{1,40}$/, 'unknown channel'),
    displayName: name,
  })
  .strict();
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = z
  .object({ displayName: name.optional(), enabled: z.boolean().optional() })
  .strict()
  .refine((v) => v.displayName !== undefined || v.enabled !== undefined, 'nothing to change');
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

/**
 * Credential values by the field keys the adapter declares. Keys are checked against the
 * adapter in the service; anything that looks like a password is refused outright.
 */
export const credentialsSchema = z
  .object({
    values: z
      .record(
        z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, 'unknown field'),
        z.string().trim().min(1, 'enter a value').max(500, 'at most 500 characters'),
      )
      .refine((v) => Object.keys(v).length > 0, 'enter at least one value')
      .refine(
        (v) => Object.keys(v).every((k) => !/pass|pwd|login/i.test(k)),
        'Bloomstone never stores channel passwords',
      ),
  })
  .strict();
export type CredentialsInput = z.infer<typeof credentialsSchema>;

export const mappingSchema = z
  .object({
    unitId: z.uuid().nullable(),
    syncAvailability: z.boolean().default(true),
    syncRates: z.boolean().default(false),
  })
  .strict();
export type MappingInput = z.infer<typeof mappingSchema>;

export const enqueueSchema = z
  .object({
    type: z.enum(USER_JOB_TYPES as unknown as [JobType, ...JobType[]]),
    /** Optional client key; repeated requests with the same key return the same job. */
    idempotencyKey: z
      .string()
      .trim()
      .regex(/^[\w.:-]{8,100}$/, '8–100 letters, digits, dots, colons, dashes or underscores')
      .optional(),
  })
  .strict();
export type EnqueueInput = z.infer<typeof enqueueSchema>;

export const jobsQuerySchema = z.object({
  accountId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
