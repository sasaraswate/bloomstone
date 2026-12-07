import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import type { DatabaseHandle } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { plans, subscriptions, tenantMemberships, tenants } from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Role } from '../auth/permissions.js';
import type { SubscriptionState } from '../billing/standing.js';

/** What the access guard needs about a workspace, read in one tenant-scoped transaction. */
export interface AccessContext {
  role: Role;
  subscription: SubscriptionState | null;
  planCode: string | null;
  planName: string | null;
  features: unknown;
}

export interface UserTenant {
  tenantId: string;
  name: string;
  slug: string;
  role: Role;
  isDemo: boolean;
  status: string;
}

/** Membership lookups used by the access guard. All queries run as the RLS-bound app role. */
@Injectable()
export class TenancyRepository {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  /** Every workspace the user belongs to (SECURITY DEFINER function app_user_tenants). */
  async userTenants(userId: string): Promise<UserTenant[]> {
    const { rows } = await this.db.execute<{
      tenant_id: string;
      name: string;
      slug: string;
      role: Role;
      is_demo: boolean;
      status: string;
    }>(sql`select * from app_user_tenants(${userId}::uuid)`);
    return rows.map((r) => ({
      tenantId: r.tenant_id,
      name: r.name,
      slug: r.slug,
      role: r.role,
      isDemo: r.is_demo,
      status: r.status,
    }));
  }

  /** The user's role in the tenant, or null. Runs inside the tenant's RLS context. */
  async membershipRole(tenantId: string, userId: string): Promise<Role | null> {
    return withTenant(this.db, { tenantId }, async (tx) => {
      const [row] = await tx
        .select({ role: tenantMemberships.role })
        .from(tenantMemberships)
        .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
        .where(and(eq(tenantMemberships.userId, userId), ne(tenants.status, 'closed')))
        .limit(1);
      return row?.role ?? null;
    });
  }

  /**
   * Role plus the workspace's current subscription (the live one, else the latest) and its
   * plan's features, or null when the user is not a member. RLS lets the app role read only
   * this tenant's subscription.
   */
  async accessContext(tenantId: string, userId: string): Promise<AccessContext | null> {
    return withTenant(this.db, { tenantId }, async (tx) => {
      const [m] = await tx
        .select({ role: tenantMemberships.role })
        .from(tenantMemberships)
        .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
        .where(and(eq(tenantMemberships.userId, userId), ne(tenants.status, 'closed')))
        .limit(1);
      if (!m) return null;
      const [s] = await tx
        .select({
          status: subscriptions.status,
          trialEndsAt: subscriptions.trialEndsAt,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
          graceUntil: subscriptions.graceUntil,
          cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
          planCode: plans.code,
          planName: plans.name,
          features: plans.features,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .orderBy(
          sql`(${subscriptions.status} in ('trialing', 'active', 'past_due')) desc`,
          sql`${subscriptions.createdAt} desc`,
        )
        .limit(1);
      if (!s) {
        return { role: m.role, subscription: null, planCode: null, planName: null, features: null };
      }
      const { planCode, planName, features, ...subscription } = s;
      return { role: m.role, subscription, planCode, planName, features };
    });
  }
}
