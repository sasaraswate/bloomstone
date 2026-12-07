import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { ApiError } from '../common/errors/api-error.js';
import { parseCookies } from '../common/http/cookies.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { TenancyRepository } from '../tenancy/tenancy.repository.js';
import { TENANT_COOKIE, TENANT_HEADER, type AccessRequest } from './access.js';
import { AUTH } from './auth.tokens.js';
import type { Auth } from './auth.js';
import { FEATURES, hasFeature, type FeatureKey } from '../billing/entitlements.js';
import { computeStanding } from '../billing/standing.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import {
  ALLOW_READ_ONLY,
  IS_PUBLIC,
  PLATFORM_ADMIN,
  REQUIRED_FEATURE,
  REQUIRED_PERMISSION,
} from './decorators.js';
import { can, type Permission } from './permissions.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Global guard, runs on every route:
 *  1. Rejects cross-site state-changing requests (CSRF defence in depth; session cookies
 *     are also SameSite=Lax).
 *  2. Requires a valid session unless the route is @Public().
 *  3. On @PlatformAdmin routes: requires the user to be a super-admin (platform_admins).
 *  4. On @RequirePermission routes: resolves the tenant (X-Tenant-Id header, else the
 *     tenant cookie, else the user's only tenant), verifies membership IN THE DATABASE and
 *     checks the role. A tenant id from the browser is only ever a request, never trusted.
 *  5. Then the subscription (docs/BILLING.md): a lapsed workspace is read-only (changes
 *     refused with SUBSCRIPTION_INACTIVE except @AllowWhenReadOnly routes), and
 *     @RequireFeature routes need the feature in the workspace's plan.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;

  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth | null,
    @Inject(ENV) env: Env,
    private readonly tenancy: TenancyRepository,
    private readonly platform: PlatformRepository,
  ) {
    this.allowedOrigins = new Set([env.APP_PUBLIC_URL, ...env.WEB_ORIGINS]);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<AccessRequest>();
    this.checkOrigin(req);

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    if (!this.auth) throw new ApiError('SERVICE_UNAVAILABLE', 'Authentication is not configured');
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new ApiError('UNAUTHENTICATED', 'Authentication required');
    req.access = {
      user: { id: session.user.id, email: session.user.email, name: session.user.name },
      sessionId: session.session.id,
    };

    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN, targets)) {
      if (!(await this.platform.isPlatformAdmin(session.user.id))) {
        throw new ApiError('FORBIDDEN', 'You do not have access to this resource');
      }
      return true;
    }

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    if (!permission) return true;

    const tenantId = await this.requestedTenant(req, session.user.id);
    const ctx = await this.tenancy.accessContext(tenantId, session.user.id);
    // Same answer whether the tenant does not exist or the user is not a member.
    if (!ctx) throw new ApiError('FORBIDDEN', 'You do not have access to this workspace');
    const { role } = ctx;
    if (!can(role, permission)) {
      throw new ApiError('FORBIDDEN', 'Your role does not allow this action', { permission, role });
    }
    const standing = computeStanding(ctx.subscription);
    req.access.tenant = { id: tenantId, role, standing, planCode: ctx.planCode };

    const feature = this.reflector.getAllAndOverride<FeatureKey | undefined>(
      REQUIRED_FEATURE,
      targets,
    );
    // A workspace with no subscription at all is platform-managed: no plan restrictions.
    if (feature && ctx.subscription && !hasFeature(ctx.features, feature)) {
      throw new ApiError(
        'FEATURE_NOT_IN_PLAN',
        `${FEATURES[feature].label} is not included in your plan. Upgrade to use it.`,
        { feature },
      );
    }
    if (
      standing.access === 'read_only' &&
      !SAFE_METHODS.has(req.method) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_READ_ONLY, targets)
    ) {
      throw new ApiError(
        'SUBSCRIPTION_INACTIVE',
        'This workspace is read-only because its subscription is not active. The owner can renew it in Settings → Billing.',
        { reason: standing.reason },
      );
    }
    return true;
  }

  private checkOrigin(req: AccessRequest): void {
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if ((origin && !this.allowedOrigins.has(origin)) || site === 'cross-site') {
      throw new ApiError('FORBIDDEN', 'Cross-site request rejected');
    }
  }

  private async requestedTenant(req: AccessRequest, userId: string): Promise<string> {
    const header = req.headers[TENANT_HEADER];
    const requested =
      (Array.isArray(header) ? header[0] : header) ??
      parseCookies(req.headers.cookie)[TENANT_COOKIE];
    if (requested) {
      if (!UUID_RE.test(requested)) {
        throw new ApiError('FORBIDDEN', 'You do not have access to this workspace');
      }
      return requested;
    }
    const tenants = await this.tenancy.userTenants(userId);
    if (tenants.length === 1) return tenants[0]!.tenantId;
    const none = tenants.length === 0;
    throw new ApiError(
      'BAD_REQUEST',
      none ? 'Create a workspace first' : 'Select a workspace first',
      {
        reason: none ? 'no_workspace' : 'workspace_not_selected',
      },
    );
  }
}
