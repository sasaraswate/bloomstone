import type { AccessRequest, RequestAccess } from './access.js';
import type { Actor } from '../tenancy/tenancy.service.js';

export type TenantRequestAccess = Required<RequestAccess>;

/** The verified actor for a tenant route (tenant and role come from AccessGuard, never the body). */
export const actorOf = (a: TenantRequestAccess, req: AccessRequest): Actor => ({
  tenantId: a.tenant.id,
  actorUserId: a.user.id,
  role: a.tenant.role,
  requestId: typeof req.id === 'string' ? req.id : null,
});
