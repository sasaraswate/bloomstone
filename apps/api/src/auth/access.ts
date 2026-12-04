import type { Request } from 'express';
import type { Role } from './permissions.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

/** Attached to the request by AccessGuard. Everything here was verified on the server. */
export interface RequestAccess {
  user: AuthenticatedUser;
  sessionId: string;
  /** Present only on tenant-scoped routes, after membership was checked in the database. */
  tenant?: { id: string; role: Role };
}

export type AccessRequest = Request & { access?: RequestAccess; id?: string };

export const TENANT_HEADER = 'x-tenant-id';
export const TENANT_COOKIE = 'bloomstone.tenant';
