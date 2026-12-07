import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../db/client.js';
import { plans, properties, subscriptions, tenantMemberships, units } from '../db/schema/index.js';
import { featureMap } from './entitlements.js';
import type { BillingIntervalKey } from './providers/provider.js';
import { computeStanding } from './standing.js';

/** Shared billing reads (platform role): the tenant service, super-admin and the sweep. */
type Db = Database | Transaction;

export type PlanRow = typeof plans.$inferSelect;
export type SubscriptionRowFull = typeof subscriptions.$inferSelect;

/** The live subscription (trialing / active / past_due), else the latest one. */
export async function currentSubscription(
  db: Db,
  tenantId: string,
  forUpdate = false,
): Promise<{ sub: SubscriptionRowFull; plan: PlanRow } | null> {
  const q = db
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.tenantId, tenantId))
    .orderBy(
      sql`(${subscriptions.status} in ('trialing', 'active', 'past_due')) desc`,
      desc(subscriptions.createdAt),
    )
    .limit(1);
  const [row] = forUpdate ? await q.for('update', { of: subscriptions }) : await q;
  return row ?? null;
}

export interface Usage {
  properties: number;
  units: number;
  users: number;
}

export async function usageOf(db: Db, tenantId: string): Promise<Usage> {
  const [p] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(properties)
    .where(and(eq(properties.tenantId, tenantId), ne(properties.status, 'archived')));
  const [u] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(units)
    .where(and(eq(units.tenantId, tenantId), ne(units.status, 'archived')));
  const [m] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tenantMemberships)
    .where(eq(tenantMemberships.tenantId, tenantId));
  return { properties: p?.n ?? 0, units: u?.n ?? 0, users: m?.n ?? 0 };
}

export interface LimitProblem {
  limit: 'properties' | 'units' | 'users';
  used: number;
  max: number;
}

/** What would be over the limit on `plan` with today's usage (blocks a downgrade). */
export function limitProblems(plan: PlanRow, usage: Usage): LimitProblem[] {
  const out: LimitProblem[] = [];
  const check = (limit: LimitProblem['limit'], max: number | null) => {
    if (max !== null && usage[limit] > max) out.push({ limit, used: usage[limit], max });
  };
  check('properties', plan.maxProperties);
  check('units', plan.maxUnits);
  check('users', plan.maxUsers);
  return out;
}

export function describeProblems(problems: LimitProblem[]): string {
  return problems.map((p) => `${p.used} ${p.limit} in use, the plan allows ${p.max}`).join('; ');
}

/** Provider plan id for a plan, interval and provider, if a super-admin has set one. */
export function providerPlanId(
  plan: PlanRow,
  provider: string,
  interval: BillingIntervalKey,
): string | null {
  const ids = plan.providerPlanIds as Record<string, Partial<Record<BillingIntervalKey, string>>>;
  const v = ids?.[provider]?.[interval];
  return typeof v === 'string' && v ? v : null;
}

export function planView(plan: PlanRow, provider: string | null) {
  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    description: plan.description,
    limits: { properties: plan.maxProperties, units: plan.maxUnits, users: plan.maxUsers },
    features: featureMap(plan.features),
    currency: plan.currency,
    monthlyPrice: plan.monthlyPrice,
    annualPrice: plan.annualPrice,
    isActive: plan.isActive,
    sortOrder: plan.sortOrder,
    // Online payment possible for this interval (provider configured and plan id set).
    payable: {
      monthly: Boolean(provider && providerPlanId(plan, provider, 'monthly')),
      annual: Boolean(provider && providerPlanId(plan, provider, 'annual')),
    },
  };
}

export function subscriptionView(sub: SubscriptionRowFull, plan: PlanRow, now = new Date()) {
  return {
    id: sub.id,
    planId: plan.id,
    planCode: plan.code,
    planName: plan.name,
    status: sub.status,
    billingInterval: sub.billingInterval,
    trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
    currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
    graceUntil: sub.graceUntil?.toISOString() ?? null,
    cancelledAt: sub.cancelledAt?.toISOString() ?? null,
    provider: sub.provider,
    providerSubscriptionId: sub.providerSubscriptionId,
    providerStatus: sub.providerStatus,
    standing: computeStanding(sub, now),
  };
}
