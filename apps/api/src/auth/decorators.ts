import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import type { AccessRequest, RequestAccess } from './access.js';
import type { Permission } from './permissions.js';

export const IS_PUBLIC = 'bloomstone:isPublic';
export const REQUIRED_PERMISSION = 'bloomstone:permission';

/** No session needed (health checks, the auth library's own routes, invitation preview). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Tenant-scoped route: resolves the tenant, verifies the user's membership in the database
 * and checks the role has `permission`. Every route touching tenant data must use this.
 */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(REQUIRED_PERMISSION, permission);

export const Access = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestAccess => {
  const access = ctx.switchToHttp().getRequest<AccessRequest>().access;
  if (!access) throw new ApiError('UNAUTHENTICATED', 'Authentication required');
  return access;
});

/** Tenant access, for routes decorated with RequirePermission. */
export const TenantAccess = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const access = ctx.switchToHttp().getRequest<AccessRequest>().access;
  if (!access?.tenant) throw new ApiError('FORBIDDEN', 'You do not have access to this resource');
  return access as Required<RequestAccess>;
});
