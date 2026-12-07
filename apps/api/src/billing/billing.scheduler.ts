import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle } from '../db/client.js';
import { subscriptions } from '../db/schema/index.js';
import { PLATFORM_DATABASE } from '../platform/tokens.js';
import { BillingService } from './billing.service.js';
import type { SubscriptionStatus } from './standing.js';
import { safeErrorForLog } from '../common/logging/logging.js';

const TICK_MS = 15 * 60_000;
const DAY = 86_400_000;

/**
 * Writes subscription time-outs back to the database every 15 minutes. Access never waits
 * for it (computeStanding evaluates dates on every request); this keeps stored statuses,
 * the super-admin list and the audit log accurate.
 *   trialing, trial ended            -> expired
 *   past_due, grace period ended     -> expired
 *   active without a payment provider (paid by invoice), period ended
 *                                    -> past_due with the usual grace period
 * Off when BILLING_SWEEP_ENABLED=false (tests call sweep() directly).
 */
@Injectable()
export class BillingScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(ENV) private readonly env: Env,
    private readonly billing: BillingService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('BillingScheduler');
  }

  onApplicationBootstrap() {
    if (!this.env.BILLING_SWEEP_ENABLED || !this.handle) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 5_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.sweep();
    } catch (e) {
      this.logger.warn({ error: safeErrorForLog(e) }, 'billing sweep failed');
    } finally {
      this.running = false;
    }
  }

  /** Returns the number of subscriptions changed. */
  async sweep(now = new Date()): Promise<number> {
    if (!this.handle) return 0;
    const db = this.handle.db;
    const changed = await db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(subscriptions)
        .where(
          or(
            and(eq(subscriptions.status, 'trialing'), lte(subscriptions.trialEndsAt, now)),
            and(eq(subscriptions.status, 'past_due'), lte(subscriptions.graceUntil, now)),
            and(
              eq(subscriptions.status, 'active'),
              isNull(subscriptions.provider),
              lte(subscriptions.currentPeriodEnd, now),
            ),
          ),
        )
        .limit(500)
        .for('update', { skipLocked: true });
      for (const s of due) {
        let status: SubscriptionStatus = 'expired';
        let graceUntil = s.graceUntil;
        let action = s.status === 'trialing' ? 'subscription.trial_ended' : 'subscription.expired';
        if (s.status === 'active') {
          status = 'past_due';
          graceUntil = new Date(s.currentPeriodEnd!.getTime() + this.env.BILLING_GRACE_DAYS * DAY);
          action = 'subscription.past_due';
        }
        await tx
          .update(subscriptions)
          .set({ status, graceUntil })
          .where(eq(subscriptions.id, s.id));
        await recordAudit(
          tx,
          { tenantId: s.tenantId, actorUserId: null, requestId: null },
          {
            action,
            entityType: 'subscription',
            entityId: s.id,
            before: { status: s.status },
            after: { status, graceUntil: graceUntil?.toISOString() ?? null, by: 'sweep' },
          },
        );
      }
      return due.length;
    });
    await this.billing.expireStaleCheckouts(now);
    return changed;
  }
}
