/**
 * Whether a workspace may use the product right now, from its subscription. Pure and
 * evaluated on every request, so access never depends on a background job having run; the
 * sweep (billing.scheduler.ts) only writes the same outcome back to the database.
 *
 *   trialing  full access until trial_ends_at, then read-only ("trial ended")
 *   active    full access
 *   past_due  full access until grace_until (payment failed, provider retrying), then read-only
 *   cancelled full access until current_period_end (already paid for), then read-only
 *   expired   read-only
 *
 * Read-only means data stays visible and exportable; nothing is deleted. Billing, workspace
 * settings and members stay usable so the owner can fix it.
 */
export const SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'cancelled',
  'expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const LIVE_STATUSES: readonly SubscriptionStatus[] = ['trialing', 'active', 'past_due'];

export interface SubscriptionState {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
  cancelAtPeriodEnd: boolean;
}

export type StandingReason =
  | 'no_subscription'
  | 'trial'
  | 'trial_ended'
  | 'paid'
  | 'ending'
  | 'grace'
  | 'grace_ended'
  | 'cancelled'
  | 'expired';

export interface Standing {
  /** Stored status. */
  status: SubscriptionStatus | null;
  /** Status once ended trials and grace periods are taken into account. */
  effectiveStatus: SubscriptionStatus | null;
  access: 'full' | 'read_only';
  reason: StandingReason;
  /** When the current access ends or renews (trial end, grace end, period end). */
  until: string | null;
  /** Whole days left until `until` (rounded up), when it is in the future. */
  daysLeft: number | null;
}

const DAY = 86_400_000;

function daysLeft(until: Date | null, now: Date): number | null {
  if (!until) return null;
  const ms = until.getTime() - now.getTime();
  return ms > 0 ? Math.ceil(ms / DAY) : 0;
}

export function computeStanding(sub: SubscriptionState | null, now = new Date()): Standing {
  if (!sub) {
    // Only the platform can create a workspace without a subscription (migration 0010
    // gave every existing workspace one); it has no limits and full access.
    return {
      status: null,
      effectiveStatus: null,
      access: 'full',
      reason: 'no_subscription',
      until: null,
      daysLeft: null,
    };
  }
  const t = now.getTime();
  const out = (
    effectiveStatus: SubscriptionStatus,
    access: Standing['access'],
    reason: StandingReason,
    until: Date | null,
  ): Standing => ({
    status: sub.status,
    effectiveStatus,
    access,
    reason,
    until: until?.toISOString() ?? null,
    daysLeft: daysLeft(until, now),
  });

  switch (sub.status) {
    case 'trialing':
      return !sub.trialEndsAt || sub.trialEndsAt.getTime() > t
        ? out('trialing', 'full', 'trial', sub.trialEndsAt)
        : out('expired', 'read_only', 'trial_ended', sub.trialEndsAt);
    case 'active':
      return out('active', 'full', sub.cancelAtPeriodEnd ? 'ending' : 'paid', sub.currentPeriodEnd);
    case 'past_due':
      return !sub.graceUntil || sub.graceUntil.getTime() > t
        ? out('past_due', 'full', 'grace', sub.graceUntil)
        : out('expired', 'read_only', 'grace_ended', sub.graceUntil);
    case 'cancelled':
      return sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() > t
        ? out('cancelled', 'full', 'cancelled', sub.currentPeriodEnd)
        : out('cancelled', 'read_only', 'cancelled', sub.currentPeriodEnd);
    case 'expired':
      return out('expired', 'read_only', 'expired', null);
  }
}

/**
 * Changes a super-admin may make by hand (e.g. after a bank transfer, or to end a pilot).
 * Payment-provider webhooks follow their own rules (provider-events.ts).
 */
export const ADMIN_TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  trialing: ['active', 'expired', 'cancelled'],
  active: ['past_due', 'cancelled', 'expired'],
  past_due: ['active', 'cancelled', 'expired'],
  cancelled: ['trialing', 'active', 'expired'],
  expired: ['trialing', 'active'],
};

export function canAdminTransition(from: SubscriptionStatus, to: SubscriptionStatus): boolean {
  return from === to || ADMIN_TRANSITIONS[from].includes(to);
}
