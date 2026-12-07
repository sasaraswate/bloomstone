import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import {
  currentSubscription,
  describeProblems,
  limitProblems,
  planView,
  subscriptionView,
  usageOf,
} from '../billing/billing-store.js';
import { featureMap } from '../billing/entitlements.js';
import { PAYMENT_PROVIDER } from '../billing/tokens.js';
import type { PaymentProvider } from '../billing/providers/provider.js';
import { canAdminTransition, computeStanding, LIVE_STATUSES } from '../billing/standing.js';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle } from '../db/client.js';
import {
  auditLogs,
  invoices,
  paymentEvents,
  plans,
  properties,
  subscriptions,
  tenantMemberships,
  tenants,
  units,
  users,
} from '../db/schema/index.js';
import { platformDb } from './platform-db.module.js';
import type {
  ListTenantsQuery,
  PlanInput,
  UpdatePlanInput,
  UpdateSubscriptionInput,
} from './schemas.js';
import { PLATFORM_DATABASE } from './tokens.js';

export interface AdminActor {
  userId: string;
  requestId: string | null;
}

/**
 * Super-admin operations (playbook Prompt 13): every workspace and its subscription, the
 * plan catalogue, and manual subscription changes (e.g. a pilot paid by bank transfer).
 * Platform role; reached only through @PlatformAdmin routes. Each subscription change is
 * written to that workspace's audit log with the super-admin as the actor.
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('AdminService');
  }

  private get db() {
    return platformDb(this.handle);
  }

  async listTenants(q: ListTenantsQuery) {
    const db = this.db;
    const where = q.q
      ? or(
          ilike(tenants.name, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`),
          ilike(tenants.slug, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`),
        )
      : undefined;
    const rows = await db
      .select()
      .from(tenants)
      .where(where)
      .orderBy(desc(tenants.createdAt))
      .limit(500);
    if (!rows.length) return { items: [], counts: {} };
    const ids = rows.map((t) => t.id);
    const count = async (table: typeof properties | typeof units) =>
      new Map(
        (
          await db
            .select({ tenantId: table.tenantId, n: sql<number>`count(*)::int` })
            .from(table)
            .where(and(inArray(table.tenantId, ids), sql`${table.status} <> 'archived'`))
            .groupBy(table.tenantId)
        ).map((r) => [r.tenantId, r.n]),
      );
    const [propCounts, unitCounts, members, subs] = await Promise.all([
      count(properties),
      count(units),
      db
        .select({
          tenantId: tenantMemberships.tenantId,
          role: tenantMemberships.role,
          email: users.email,
        })
        .from(tenantMemberships)
        .innerJoin(users, eq(users.id, tenantMemberships.userId))
        .where(inArray(tenantMemberships.tenantId, ids)),
      db
        .select({ sub: subscriptions, plan: plans })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(inArray(subscriptions.tenantId, ids))
        .orderBy(
          sql`(${subscriptions.status} in ('trialing', 'active', 'past_due')) desc`,
          desc(subscriptions.createdAt),
        ),
    ]);
    const subByTenant = new Map<string, (typeof subs)[number]>();
    for (const s of subs) if (!subByTenant.has(s.sub.tenantId)) subByTenant.set(s.sub.tenantId, s);

    const items = rows.map((t) => {
      const s = subByTenant.get(t.id);
      const ms = members.filter((m) => m.tenantId === t.id);
      return {
        id: t.id,
        name: t.name,
        slug: t.slug,
        isDemo: t.isDemo,
        tenantStatus: t.status,
        createdAt: t.createdAt.toISOString(),
        owners: ms.filter((m) => m.role === 'owner').map((m) => m.email),
        usage: {
          properties: propCounts.get(t.id) ?? 0,
          units: unitCounts.get(t.id) ?? 0,
          users: ms.length,
        },
        subscription: s ? subscriptionView(s.sub, s.plan) : null,
        standing: computeStanding(s?.sub ?? null),
      };
    });
    const filtered = items.filter((i) =>
      q.status === 'all'
        ? true
        : q.status === 'read_only'
          ? i.standing.access === 'read_only'
          : i.standing.effectiveStatus === q.status,
    );
    const counts: Record<string, number> = { all: items.length, read_only: 0 };
    for (const i of items) {
      const k = i.standing.effectiveStatus ?? 'none';
      counts[k] = (counts[k] ?? 0) + 1;
      if (i.standing.access === 'read_only') counts.read_only! += 1;
    }
    return { items: filtered, counts };
  }

  async tenant(id: string) {
    const db = this.db;
    const [t] = await db.select().from(tenants).where(eq(tenants.id, id));
    if (!t) throw new ApiError('NOT_FOUND', 'Workspace not found');
    const [current, usage, history, inv, events, audit, members] = await Promise.all([
      currentSubscription(db, id),
      usageOf(db, id),
      db
        .select({ sub: subscriptions, plan: plans })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(subscriptions.tenantId, id))
        .orderBy(desc(subscriptions.createdAt)),
      db
        .select()
        .from(invoices)
        .where(eq(invoices.tenantId, id))
        .orderBy(desc(invoices.createdAt))
        .limit(50),
      db
        .select({
          id: paymentEvents.id,
          eventType: paymentEvents.eventType,
          outcome: paymentEvents.outcome,
          receivedAt: paymentEvents.receivedAt,
        })
        .from(paymentEvents)
        .where(eq(paymentEvents.tenantId, id))
        .orderBy(desc(paymentEvents.receivedAt))
        .limit(50),
      db
        .select({
          action: auditLogs.action,
          createdAt: auditLogs.createdAt,
          after: auditLogs.after,
          actorUserId: auditLogs.actorUserId,
        })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.tenantId, id),
            or(
              sql`${auditLogs.action} like 'subscription.%'`,
              sql`${auditLogs.action} like 'billing.%'`,
            ),
          ),
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(50),
      db
        .select({ name: users.displayName, email: users.email, role: tenantMemberships.role })
        .from(tenantMemberships)
        .innerJoin(users, eq(users.id, tenantMemberships.userId))
        .where(eq(tenantMemberships.tenantId, id))
        .orderBy(asc(tenantMemberships.createdAt)),
    ]);
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      isDemo: t.isDemo,
      tenantStatus: t.status,
      createdAt: t.createdAt.toISOString(),
      members,
      usage,
      subscription: current ? subscriptionView(current.sub, current.plan) : null,
      notes: current?.sub.notes ?? null,
      standing: computeStanding(current?.sub ?? null),
      history: history.map((h) => subscriptionView(h.sub, h.plan)),
      invoices: inv.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        currency: i.currency,
        total: i.total,
        paidAt: i.paidAt?.toISOString() ?? null,
        issuedAt: i.issuedAt?.toISOString() ?? null,
      })),
      paymentEvents: events.map((e) => ({ ...e, receivedAt: e.receivedAt.toISOString() })),
      audit: audit.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      plans: (await db.select().from(plans).orderBy(asc(plans.sortOrder))).map((p) =>
        planView(p, this.provider?.key ?? null),
      ),
    };
  }

  /** Manual change by a super-admin (comp a pilot, record a bank transfer, end a trial…). */
  async updateSubscription(admin: AdminActor, tenantId: string, input: UpdateSubscriptionInput) {
    return this.db.transaction(async (tx) => {
      const [t] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId));
      if (!t) throw new ApiError('NOT_FOUND', 'Workspace not found');
      const current = await currentSubscription(tx, tenantId, true);
      let plan = current?.plan;
      if (input.planCode) {
        const [p] = await tx.select().from(plans).where(eq(plans.code, input.planCode));
        if (!p) throw new ApiError('NOT_FOUND', 'Plan not found');
        plan = p;
      }
      if (!plan) throw new ApiError('BAD_REQUEST', 'Choose a plan for this workspace');
      if (input.planCode && !input.allowOverLimit) {
        const problems = limitProblems(plan, await usageOf(tx, tenantId));
        if (problems.length) {
          throw new ApiError(
            'CONFLICT',
            `${plan.name} is smaller than this workspace: ${describeProblems(problems)}.`,
            { reason: 'over_limits', problems },
          );
        }
      }
      const status = input.status ?? current?.sub.status ?? 'trialing';
      if (current && !canAdminTransition(current.sub.status, status)) {
        throw new ApiError(
          'CONFLICT',
          `A subscription cannot go from ${current.sub.status} to ${status} by hand`,
        );
      }
      const now = Date.now();
      const trialEndsAt =
        input.trialEndsAt !== undefined ? input.trialEndsAt : (current?.sub.trialEndsAt ?? null);
      if (status === 'trialing' && (!trialEndsAt || trialEndsAt.getTime() <= now)) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'trialEndsAt', message: 'A trial needs an end date in the future' },
        ]);
      }
      const currentPeriodEnd =
        input.currentPeriodEnd !== undefined
          ? input.currentPeriodEnd
          : (current?.sub.currentPeriodEnd ?? null);
      if (status === 'active' && !current?.sub.provider && !currentPeriodEnd) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'currentPeriodEnd', message: 'Say until when the workspace has paid' },
        ]);
      }
      const values = {
        planId: plan.id,
        status,
        billingInterval: input.billingInterval ?? current?.sub.billingInterval ?? 'monthly',
        trialEndsAt,
        currentPeriodEnd,
        currentPeriodStart:
          current?.sub.status !== 'active' && status === 'active'
            ? new Date()
            : (current?.sub.currentPeriodStart ?? new Date()),
        graceUntil:
          input.graceUntil !== undefined
            ? input.graceUntil
            : status === 'past_due'
              ? (current?.sub.graceUntil ?? null)
              : null,
        cancelledAt: status === 'cancelled' ? (current?.sub.cancelledAt ?? new Date()) : null,
        notes: input.notes !== undefined ? input.notes : (current?.sub.notes ?? null),
      };
      let row;
      if (current) {
        [row] = await tx
          .update(subscriptions)
          .set(values)
          .where(eq(subscriptions.id, current.sub.id))
          .returning();
      } else {
        [row] = await tx
          .insert(subscriptions)
          .values({ tenantId, ...values })
          .returning();
      }
      if ((LIVE_STATUSES as readonly string[]).includes(status)) {
        await tx
          .update(tenants)
          .set({ status: status === 'trialing' ? 'trial' : 'active' })
          .where(and(eq(tenants.id, tenantId), sql`${tenants.status} in ('trial', 'active')`));
      }
      await recordAudit(
        tx,
        { tenantId, actorUserId: admin.userId, requestId: admin.requestId },
        {
          action: 'subscription.changed_by_admin',
          entityType: 'subscription',
          entityId: row!.id,
          before: current
            ? {
                plan: current.plan.code,
                status: current.sub.status,
                trialEndsAt: current.sub.trialEndsAt,
                currentPeriodEnd: current.sub.currentPeriodEnd,
                graceUntil: current.sub.graceUntil,
              }
            : null,
          after: {
            plan: plan.code,
            status,
            trialEndsAt: values.trialEndsAt,
            currentPeriodEnd: values.currentPeriodEnd,
            graceUntil: values.graceUntil,
            allowOverLimit: input.allowOverLimit || undefined,
            note: values.notes,
          },
        },
      );
      return subscriptionView(row!, plan);
    });
  }

  // ------------------------------------------------------------------ plans

  async listPlans() {
    const db = this.db;
    const rows = await db.select().from(plans).orderBy(asc(plans.sortOrder), asc(plans.name));
    const inUse = await db
      .select({ planId: subscriptions.planId, n: sql<number>`count(*)::int` })
      .from(subscriptions)
      .where(inArray(subscriptions.status, ['trialing', 'active', 'past_due']))
      .groupBy(subscriptions.planId);
    return {
      items: rows.map((p) => ({
        ...planView(p, this.provider?.key ?? null),
        providerPlanIds: p.providerPlanIds,
        liveSubscriptions: inUse.find((u) => u.planId === p.id)?.n ?? 0,
      })),
      provider: this.provider ? { key: this.provider.key, mode: this.provider.mode } : null,
    };
  }

  async createPlan(admin: AdminActor, input: PlanInput) {
    const [row] = await this.db
      .insert(plans)
      .values({ ...input, features: featureMap(input.features) })
      .onConflictDoNothing({ target: plans.code })
      .returning();
    if (!row) throw new ApiError('CONFLICT', 'A plan with this code already exists');
    this.logger.info({ admin: admin.userId, plan: row.code }, 'plan created');
    return planView(row, this.provider?.key ?? null);
  }

  /**
   * Edit a plan. Lowering a limit below what some workspaces already use deletes nothing:
   * those workspaces simply cannot add more until they are under it. They are counted in
   * the answer so the super-admin knows.
   */
  async updatePlan(admin: AdminActor, id: string, input: UpdatePlanInput) {
    const db = this.db;
    const [before] = await db.select().from(plans).where(eq(plans.id, id));
    if (!before) throw new ApiError('NOT_FOUND', 'Plan not found');
    const { features, providerPlanIds, ...rest } = input;
    const [row] = await db
      .update(plans)
      .set({
        ...rest,
        ...(features ? { features: { ...featureMap(before.features), ...features } } : {}),
        ...(providerPlanIds
          ? {
              providerPlanIds: {
                ...(before.providerPlanIds as object),
                ...Object.fromEntries(
                  Object.entries(providerPlanIds).map(([k, v]) => [
                    k,
                    Object.fromEntries(Object.entries(v ?? {}).filter(([, x]) => x)),
                  ]),
                ),
              },
            }
          : {}),
      })
      .where(eq(plans.id, id))
      .returning();
    const live = await db
      .select({ tenantId: subscriptions.tenantId })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.planId, id),
          inArray(subscriptions.status, ['trialing', 'active', 'past_due']),
        ),
      );
    let overLimit = 0;
    for (const s of live) {
      if (limitProblems(row!, await usageOf(db, s.tenantId)).length) overLimit += 1;
    }
    this.logger.info(
      { admin: admin.userId, plan: row!.code, changes: Object.keys(input) },
      'plan updated',
    );
    return { plan: planView(row!, this.provider?.key ?? null), workspacesOverLimit: overLimit };
  }
}
