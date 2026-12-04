import { z } from 'zod';
import { isValidTimeZone } from '../config/env.js';
import { ROLES } from '../auth/permissions.js';

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

export const workspaceName = z.string().trim().min(2, 'at least 2 characters').max(80);
export const countryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'must be a 2-letter ISO country code');
export const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => CURRENCIES.has(c), 'must be an ISO 4217 currency code');
export const timeZone = z.string().trim().refine(isValidTimeZone, 'must be a valid IANA time zone');

export const createWorkspaceSchema = z.object({
  name: workspaceName,
  countryCode: countryCode.default('IN'),
  currency: currencyCode.default('INR'),
  timeZone: timeZone.default('Asia/Kolkata'),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = z
  .object({
    name: workspaceName,
    countryCode,
    currency: currencyCode,
    timeZone,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export const selectWorkspaceSchema = z.object({ workspaceId: z.uuid() });

export const roleSchema = z.enum(ROLES);
export const updateMemberSchema = z.object({ role: roleSchema }).strict();

export const createInvitationSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email()),
    role: roleSchema.exclude(['owner']),
  })
  .strict();

export const invitationTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{32,64}$/, 'invalid invitation token');
export const acceptInvitationSchema = z.object({ token: invitationTokenSchema }).strict();
export const uuidParam = z.uuid();
