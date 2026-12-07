import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import { ApiError } from '../common/errors/api-error.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle } from '../db/client.js';
import { billingCheckouts, invoices, plans, subscriptions } from '../db/schema/index.js';
import { platformDb } from '../platform/platform-db.module.js';
import { PLATFORM_DATABASE } from '../platform/tokens.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  currentSubscription,
  describeProblems,
  limitProblems,
  planView,
  providerPlanId,
  subscriptionView,
  usageOf,
} from './billing-store.js';
import { THIRD_PARTY_COSTS } from './costs.js';
import { PAYMENT_PROVIDER } from './tokens.js';
import { ProviderError, type PaymentProvider } from './providers/provider.js';
import type { ChangePlanInput } from './schemas.js';
import { computeStanding } from './standing.js';

/**
 * The workspace owner's side of billing (playbook Prompt 13): see the plan, usage, invoices
 * and third-party costs; change plan during the trial; start a provider checkout for a paid
 * plan; cancel. All writes go through the platform role; the tenant id always comes from
 * AccessGuard. Nothing here charges money: a provider checkout only creates a hosted payment
 * page, and the subscription changes when the provider's signed webhook confirms payment.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
    @Inject(ENV) private readonly env: Env,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('BillingService');
  }

  private get db() {
    return platformDb(this.handle);
  }

  async overview(actor: Actor) {
    const db = this.db;
    const [current, usage, catalogue, history, checkouts] = await Promise.all([
      currentSubscription(db, actor.tenantId),
      usageOf(db, actor.tenantId),
      db.select().from(plans).where(eq(plans.isActive, true)).orderBy(asc(plans.sortOrder)),
      db
        .select()
        .from(invoices)
        .where(eq(invoices.tenantId, actor.tenantId))
        .orderBy(desc(invoices.createdAt))
        .limit(50),
      db
        .select()
        .from(billingCheckouts)
        .where(
          and(
            eq(billingCheckouts.tenantId, actor.tenantId),
            eq(billingCheckouts.status, 'created'),
          ),
        )
        .orderBy(desc(billingCheckouts.createdAt))
        .limit(5),
    ]);
    const providerKey = this.provider?.key ?? null;
    return {
      subscription: current ? subscriptionView(current.sub, current.plan) : null,
      standing: computeStanding(current?.sub ?? null),
      currentPlan: current ? planView(current.plan, providerKey) : null,
      usage,
      plans: catalogue.map((p) => planView(p, providerKey)),
      invoices: history.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        currency: i.currency,
        subtotal: i.subtotal,
        taxAmount: i.taxAmount,
        total: i.total,
        periodStart: i.periodStart,
        periodEnd: i.periodEnd,
        issuedAt: i.issuedAt?.toISOString() ?? null,
        paidAt: i.paidAt?.toISOString() ?? null,
        provider: i.provider,
      })),
      pendingCheckouts: checkouts.map((c) => ({
        id: c.id,
        planId: c.planId,
        interval: c.billingInterval,
        checkoutUrl: c.checkoutUrl,
        createdAt: c.createdAt.toISOString(),
      })),
      provider: this.provider
        ? { key: this.provider.key, name: this.provider.name, mode: this.provider.mode }
        : null,
      graceDays: this.env.BILLING_GRACE_DAYS,
      thirdPartyCosts: THIRD_PARTY_COSTS,
    };
  }

  private async loadTarget(code: string) {
    const [plan] = await this.db.select().from(plans).where(eq(plans.code, code));
    if (!plan || !plan.isActive) throw new ApiError('NOT_FOUND', 'Plan not found');
    return plan;
  }

  /**
   * Change plan during the free trial: immediate, no payment. Moving to a smaller plan is
   * refused while usage is above its limits. After the trial, plans change through checkout.
   */
  async changePlan(actor: Actor, input: ChangePlanInput) {
    const target = await this.loadTarget(input.planCode);
    return this.db.transaction(async (tx) => {
      const current = await currentSubscription(tx, actor.tenantId, true);
      if (!current) throw new ApiError('NOT_FOUND', 'This workspace has no subscription');
      const standing = computeStanding(current.sub);
      if (standing.effectiveStatus !== 'trialing') {
        throw new ApiError(
          'CONFLICT',
          'Plans can be switched freely only during the trial. Subscribe to the plan instead.',
          { reason: 'checkout_required' },
        );
      }
      if (current.plan.id === target.id && current.sub.billingInterval === input.interval) {
        return subscriptionView(current.sub, current.plan);
      }
      const problems = limitProblems(target, await usageOf(tx, actor.tenantId));
      if (problems.length) {
        throw new ApiError(
          'CONFLICT',
          `${target.name} is too small for this workspace: ${describeProblems(problems)}.`,
          { reason: 'over_limits', problems },
        );
      }
      const [after] = await tx
        .update(subscriptions)
        .set({ planId: target.id, billingInterval: input.interval })
        .where(eq(subscriptions.id, current.sub.id))
        .returning();
      await recordAudit(tx, actor, {
        action: 'subscription.plan_changed',
        entityType: 'subscription',
        entityId: current.sub.id,
        before: { plan: current.plan.code, interval: current.sub.billingInterval },
        after: { plan: target.code, interval: input.interval, during: 'trial' },
      });
      return subscriptionView(after!, target);
    });
  }

  /**
   * Start paying for a plan: creates the subscription at the payment provider and returns
   * its hosted payment page. Nothing changes here until the provider confirms payment.
   */
  async checkout(actor: Actor, input: ChangePlanInput) {
    if (!this.provider) {
      throw new ApiError(
        'SERVICE_UNAVAILABLE',
        'Online payment is not set up on this server yet. Contact support to change plan.',
      );
    }
    const target = await this.loadTarget(input.planCode);
    const providerPlan = providerPlanId(target, this.provider.key, input.interval);
    if (!providerPlan) {
      throw new ApiError(
        'CONFLICT',
        `${target.name} cannot be paid ${input.interval === 'annual' ? 'annually' : 'monthly'} online yet.`,
        { reason: 'no_provider_plan' },
      );
    }
    const problems = limitProblems(target, await usageOf(this.db, actor.tenantId));
    if (problems.length) {
      throw new ApiError(
        'CONFLICT',
        `${target.name} is too small for this workspace: ${describeProblems(problems)}.`,
        { reason: 'over_limits', problems },
      );
    }
    const checkoutId = randomUUID();
    let result;
    try {
      result = await this.provider.createCheckout({
        providerPlanId: providerPlan,
        interval: input.interval,
        tenantId: actor.tenantId,
        planCode: target.code,
        checkoutId,
      });
    } catch (e) {
      if (e instanceof ProviderError) throw new ApiError('SERVICE_UNAVAILABLE', e.message);
      throw e;
    }
    return this.db.transaction(async (tx) => {
      // Older unpaid checkouts of this workspace are superseded.
      await tx
        .update(billingCheckouts)
        .set({ status: 'expired' })
        .where(
          and(
            eq(billingCheckouts.tenantId, actor.tenantId),
            eq(billingCheckouts.status, 'created'),
          ),
        );
      await tx.insert(billingCheckouts).values({
        id: checkoutId,
        tenantId: actor.tenantId,
        planId: target.id,
        billingInterval: input.interval,
        provider: this.provider!.key,
        providerSubscriptionId: result.providerSubscriptionId,
        checkoutUrl: result.checkoutUrl,
        createdByUserId: actor.actorUserId ?? null,
      });
      await recordAudit(tx, actor, {
        action: 'billing.checkout_started',
        entityType: 'billing_checkout',
        entityId: checkoutId,
        after: {
          plan: target.code,
          interval: input.interval,
          provider: this.provider!.key,
          mode: this.provider!.mode,
        },
      });
      return { checkoutId, checkoutUrl: result.checkoutUrl, mode: this.provider!.mode };
    });
  }

  /**
   * Cancel. Access continues until the end of what was paid for (or the trial). A
   * provider-backed subscription is cancelled at the provider at the end of its cycle first.
   */
  async cancel(actor: Actor) {
    const current = await currentSubscription(this.db, actor.tenantId);
    if (!current || !['trialing', 'active', 'past_due'].includes(current.sub.status)) {
      throw new ApiError('CONFLICT', 'There is no active subscription to cancel');
    }
    if (current.sub.provider && current.sub.providerSubscriptionId) {
      const provider = this.providerFor(current.sub.provider);
      try {
        await provider.cancel(current.sub.providerSubscriptionId, true);
      } catch (e) {
        if (e instanceof ProviderError) throw new ApiError('SERVICE_UNAVAILABLE', e.message);
        throw e;
      }
    }
    return this.db.transaction(async (tx) => {
      const locked = await currentSubscription(tx, actor.tenantId, true);
      if (!locked || locked.sub.id !== current.sub.id) {
        throw new ApiError('CONFLICT', 'The subscription changed meanwhile. Reload and try again.');
      }
      const s = locked.sub;
      const accessUntil = s.status === 'trialing' ? s.trialEndsAt : s.currentPeriodEnd;
      const [after] = await tx
        .update(subscriptions)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelAtPeriodEnd: false,
          currentPeriodEnd: accessUntil,
        })
        .where(eq(subscriptions.id, s.id))
        .returning();
      await recordAudit(tx, actor, {
        action: 'subscription.cancelled',
        entityType: 'subscription',
        entityId: s.id,
        before: { status: s.status },
        after: { status: 'cancelled', accessUntil: accessUntil?.toISOString() ?? null },
      });
      return subscriptionView(after!, locked.plan);
    });
  }

  /** Undo cancelling a free trial while the trial period is still running. */
  async resumeTrial(actor: Actor) {
    return this.db.transaction(async (tx) => {
      const current = await currentSubscription(tx, actor.tenantId, true);
      const s = current?.sub;
      if (
        !current ||
        !s ||
        s.status !== 'cancelled' ||
        s.provider ||
        !s.trialEndsAt ||
        s.trialEndsAt.getTime() <= Date.now()
      ) {
        throw new ApiError('CONFLICT', 'Only a cancelled trial that has not ended can be resumed');
      }
      const [after] = await tx
        .update(subscriptions)
        .set({ status: 'trialing', cancelledAt: null })
        .where(eq(subscriptions.id, s.id))
        .returning();
      await recordAudit(tx, actor, {
        action: 'subscription.trial_resumed',
        entityType: 'subscription',
        entityId: s.id,
        before: { status: 'cancelled' },
        after: { status: 'trialing' },
      });
      return subscriptionView(after!, current.plan);
    });
  }

  private providerFor(key: string): PaymentProvider {
    if (!this.provider || this.provider.key !== key) {
      throw new ApiError(
        'SERVICE_UNAVAILABLE',
        'The payment provider for this subscription is not configured on this server',
      );
    }
    return this.provider;
  }

  /** Housekeeping for the sweep: unpaid checkouts older than two days are expired. */
  async expireStaleCheckouts(now = new Date()) {
    await this.db
      .update(billingCheckouts)
      .set({ status: 'expired' })
      .where(
        and(
          eq(billingCheckouts.status, 'created'),
          lt(billingCheckouts.createdAt, new Date(now.getTime() - 2 * 86_400_000)),
        ),
      );
  }
}
