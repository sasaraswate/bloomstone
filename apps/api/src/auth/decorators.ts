import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import type { AccessRequest, RequestAccess } from './access.js';
import type { FeatureKey } from '../billing/entitlements.js';
import type { Permission } from './permissions.js';

export const IS_PUBLIC = 'bloomstone:isPublic';
export const REQUIRED_PERMISSION = 'bloomstone:permission';
export const ALLOW_READ_ONLY = 'bloomstone:allowReadOnly';
export const REQUIRED_FEATURE = 'bloomstone:feature';
export const PLATFORM_ADMIN = 'bloomstone:platformAdmin';

/** No session needed (health checks, the auth library's own routes, invitation preview). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Tenant-scoped route: resolves the tenant, verifies the user's membership in the database
 * and checks the role has `permission`. Every route touching tenant data must use this.
 */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(REQUIRED_PERMISSION, permission);

/**
 * Changes still allowed when the workspace is read-only because its subscription lapsed:
 * billing, workspace settings and members, so the owner can always fix the account.
 */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_READ_ONLY, true);

/** Route needs a plan feature (billing/entitlements.ts). Checked by AccessGuard. */
export const RequireFeature = (feature: FeatureKey) => SetMetadata(REQUIRED_FEATURE, feature);

/**
 * Super-admin (platform operator) route. Not tenant-scoped: AccessGuard checks the user is
 * in platform_admins, through the platform role.
 */
export const PlatformAdmin = () => SetMetadata(PLATFORM_ADMIN, true);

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
