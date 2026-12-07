import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import { ApiError } from '../common/errors/api-error.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import {
  billingCheckouts,
  invoices,
  paymentEvents,
  plans,
  subscriptions,
  tenants,
} from '../db/schema/index.js';
import { platformDb } from '../platform/platform-db.module.js';
import { PLATFORM_DATABASE } from '../platform/tokens.js';
import { currentSubscription } from './billing-store.js';
import { applyProviderEvent } from './provider-events.js';
import { ProviderError, type PaymentProvider, type ProviderEvent } from './providers/provider.js';
import { PAYMENT_PROVIDER } from './tokens.js';
import { safeErrorForLog } from '../common/logging/logging.js';

export type WebhookOutcome = 'applied' | 'ignored' | 'duplicate';

const dateOnly = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Payment-provider webhooks (playbook Prompt 13):
 *  1. the signature is checked over the raw body before anything else; unsigned or
 *     wrongly signed requests are refused and not stored;
 *  2. each event is stored once: the unique (provider, event_id) index turns a repeated
 *     delivery into a no-op ("duplicate"), even when two deliveries race;
 *  3. the event and its effect commit together, so a failure makes the provider retry;
 *  4. events older than the last one applied to the same subscription do not change its
 *     status (out-of-order delivery), though a payment they carry is still recorded.
 */
@Injectable()
export class BillingWebhooksService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
    @Inject(ENV) private readonly env: Env,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('BillingWebhooks');
  }

  async receive(
    providerKey: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | undefined>,
  ): Promise<{ outcome: WebhookOutcome }> {
    const provider = this.provider;
    if (!provider || provider.key !== providerKey) {
      throw new ApiError('NOT_FOUND', 'Resource not found');
    }
    if (!rawBody?.length || !provider.verifyWebhook(rawBody, headers)) {
      throw new ApiError('UNAUTHENTICATED', 'Invalid webhook signature');
    }
    let event: ProviderEvent;
    try {
      event = provider.parseWebhook(rawBody, headers);
    } catch (e) {
      throw new ApiError('BAD_REQUEST', e instanceof ProviderError ? e.message : 'Bad webhook');
    }
    const payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    const db = platformDb(this.handle);

    const result = await db.transaction(async (tx) => {
      const [stored] = await tx
        .insert(paymentEvents)
        .values({
          provider: provider.key,
          eventId: event.eventId,
          eventType: event.type,
          providerSubscriptionId: event.providerSubscriptionId,
          payload,
        })
        .onConflictDoNothing({ target: [paymentEvents.provider, paymentEvents.eventId] })
        .returning({ id: paymentEvents.id });
      if (!stored) return { outcome: 'duplicate' as const, cancelOld: null };

      const r = await this.apply(tx, provider.key, event);
      await tx
        .update(paymentEvents)
        .set({ outcome: r.outcome, tenantId: r.tenantId, processedAt: new Date() })
        .where(eq(paymentEvents.id, stored.id));
      return { outcome: r.outcome, cancelOld: r.cancelOld };
    });

    // A plan change through a new checkout replaces the old provider subscription.
    if (result.cancelOld) {
      try {
        await provider.cancel(result.cancelOld, false);
      } catch (e) {
        this.logger.warn(
          { error: safeErrorForLog(e), subscription: result.cancelOld },
          'could not cancel the replaced provider subscription; cancel it in the provider dashboard',
        );
      }
    }
    return { outcome: result.outcome };
  }

  private async apply(
    tx: Transaction,
    providerKey: string,
    event: ProviderEvent,
  ): Promise<{
    outcome: 'applied' | 'ignored';
    tenantId: string | null;
    cancelOld: string | null;
  }> {
    const ref = event.providerSubscriptionId;
    if (!ref) return { outcome: 'ignored', tenantId: null, cancelOld: null };
    const ctx = (tenantId: string) => ({ tenantId, actorUserId: null, requestId: null });

    // 1. A checkout being paid for: the workspace moves to the plan it chose.
    const [checkout] = await tx
      .select()
      .from(billingCheckouts)
      .where(
        and(
          eq(billingCheckouts.provider, providerKey),
          eq(billingCheckouts.providerSubscriptionId, ref),
        ),
      )
      .for('update');
    if (
      checkout &&
      checkout.status === 'created' &&
      ['activated', 'charged'].includes(event.kind)
    ) {
      const current = await currentSubscription(tx, checkout.tenantId, true);
      const live = current && ['trialing', 'active', 'past_due'].includes(current.sub.status);
      const base = live
        ? current.sub
        : {
            status: 'expired' as const,
            currentPeriodStart: null,
            currentPeriodEnd: null,
            graceUntil: null,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
          };
      const patch = applyProviderEvent(base, event, this.env.BILLING_GRACE_DAYS) ?? {};
      const values = {
        ...patch,
        // A new paid cycle starts now; the old trial or provider period no longer applies.
        currentPeriodStart: event.currentStart ?? new Date(),
        currentPeriodEnd: event.currentEnd ?? patch.currentPeriodEnd ?? null,
        planId: checkout.planId,
        billingInterval: checkout.billingInterval,
        provider: providerKey,
        providerSubscriptionId: ref,
      };
      let subscriptionId: string;
      let cancelOld: string | null = null;
      if (live) {
        if (
          current.sub.providerSubscriptionId &&
          current.sub.providerSubscriptionId !== ref &&
          current.sub.provider === providerKey
        ) {
          cancelOld = current.sub.providerSubscriptionId;
        }
        await tx.update(subscriptions).set(values).where(eq(subscriptions.id, current.sub.id));
        subscriptionId = current.sub.id;
      } else {
        const [row] = await tx
          .insert(subscriptions)
          .values({ tenantId: checkout.tenantId, ...values, status: 'active' })
          .returning({ id: subscriptions.id });
        subscriptionId = row!.id;
      }
      await tx
        .update(billingCheckouts)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(billingCheckouts.id, checkout.id));
      await this.recordPayment(tx, checkout.tenantId, subscriptionId, providerKey, event);
      await this.syncTenantStatus(tx, checkout.tenantId);
      const [plan] = await tx.select().from(plans).where(eq(plans.id, checkout.planId));
      await recordAudit(tx, ctx(checkout.tenantId), {
        action: 'subscription.activated',
        entityType: 'subscription',
        entityId: subscriptionId,
        before: current
          ? { plan: current.plan.code, status: current.sub.status }
          : { status: 'none' },
        after: {
          plan: plan?.code,
          interval: checkout.billingInterval,
          status: values.status,
          provider: providerKey,
          event: event.type,
        },
      });
      return { outcome: 'applied', tenantId: checkout.tenantId, cancelOld };
    }

    // 2. An existing provider-backed subscription.
    const [sub] = await tx
      .select()
      .from(subscriptions)
      .where(
        and(eq(subscriptions.provider, providerKey), eq(subscriptions.providerSubscriptionId, ref)),
      )
      .for('update');
    if (!sub) {
      return { outcome: 'ignored', tenantId: checkout?.tenantId ?? null, cancelOld: null };
    }
    await this.recordPayment(tx, sub.tenantId, sub.id, providerKey, event);
    if (await this.isStale(tx, providerKey, ref, event)) {
      return { outcome: 'ignored', tenantId: sub.tenantId, cancelOld: null };
    }
    const patch = applyProviderEvent(sub, event, this.env.BILLING_GRACE_DAYS);
    if (!patch) return { outcome: 'ignored', tenantId: sub.tenantId, cancelOld: null };
    await tx.update(subscriptions).set(patch).where(eq(subscriptions.id, sub.id));
    if (patch.status && patch.status !== sub.status) {
      await this.syncTenantStatus(tx, sub.tenantId);
      await recordAudit(tx, ctx(sub.tenantId), {
        action: `subscription.${patch.status}`,
        entityType: 'subscription',
        entityId: sub.id,
        before: { status: sub.status },
        after: {
          status: patch.status,
          graceUntil: patch.graceUntil ?? sub.graceUntil,
          event: event.type,
        },
      });
    }
    return { outcome: 'applied', tenantId: sub.tenantId, cancelOld: null };
  }

  /** True when a later event for this subscription has already been applied. */
  private async isStale(tx: Transaction, provider: string, ref: string, event: ProviderEvent) {
    if (!event.createdAt) return false;
    const [row] = await tx
      .select({
        latest: sql<string | null>`max((${paymentEvents.payload}->>'created_at')::bigint)::text`,
      })
      .from(paymentEvents)
      .where(
        and(
          eq(paymentEvents.provider, provider),
          eq(paymentEvents.providerSubscriptionId, ref),
          eq(paymentEvents.outcome, 'applied'),
        ),
      );
    const latest = row?.latest ? Number(row.latest) * 1000 : null;
    return latest !== null && event.createdAt.getTime() < latest;
  }

  /** Billing history: a successful charge is a paid invoice; a failed charge is recorded too. */
  private async recordPayment(
    tx: Transaction,
    tenantId: string,
    subscriptionId: string,
    provider: string,
    event: ProviderEvent,
  ) {
    const p = event.payment;
    if (!p) return;
    const paid = event.kind === 'charged' || event.kind === 'activated';
    const failed = event.kind === 'payment_failed' || p.status === 'failed';
    if (!paid && !failed) return;
    if (paid && p.status !== 'captured' && p.status !== 'authorized') return;
    const ref = paid ? (p.invoiceId ?? p.id) : `failed:${p.id}`;
    const when = event.createdAt ?? new Date();
    await tx
      .insert(invoices)
      .values({
        tenantId,
        subscriptionId,
        number: `${provider === 'razorpay' ? 'RZP' : provider.toUpperCase().slice(0, 3)}-${ref.replace(/^failed:/, 'F-')}`,
        status: paid ? 'paid' : 'failed',
        currency: p.currency,
        // The provider reports one total; any GST split comes with proper tax invoices
        // (docs/BILLING.md), so subtotal = total here.
        subtotal: p.amount,
        taxAmount: '0',
        total: p.amount,
        periodStart: dateOnly(event.currentStart),
        periodEnd: dateOnly(event.currentEnd),
        issuedAt: when,
        paidAt: paid ? when : null,
        provider,
        providerInvoiceId: ref,
      })
      .onConflictDoNothing();
  }

  /** Keep tenants.status (trial/active) in line with the subscription. */
  private async syncTenantStatus(tx: Transaction, tenantId: string) {
    const current = await currentSubscription(tx, tenantId);
    if (!current) return;
    const status = current.sub.status === 'trialing' ? 'trial' : 'active';
    await tx
      .update(tenants)
      .set({ status })
      .where(and(eq(tenants.id, tenantId), sql`${tenants.status} in ('trial', 'active')`));
  }
}
