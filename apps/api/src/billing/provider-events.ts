import type { ProviderEvent } from './providers/provider.js';
import type { SubscriptionStatus } from './standing.js';

/**
 * How a verified provider event changes a subscription. Pure: the service loads the row,
 * calls this, and writes the patch. Idempotent by construction (applying the same event
 * twice gives the same row), and duplicate deliveries are also stopped earlier by the
 * unique (provider, event_id) index on payment_events.
 */
export interface SubscriptionRow {
  status: SubscriptionStatus;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
}

export type SubscriptionPatch = Partial<SubscriptionRow> & { providerStatus?: string | null };

const DAY = 86_400_000;

export function applyProviderEvent(
  sub: SubscriptionRow,
  event: ProviderEvent,
  graceDays: number,
  now = new Date(),
): SubscriptionPatch | null {
  const providerStatus = event.providerStatus ?? undefined;
  const periods = (): Partial<SubscriptionRow> => {
    // Never move a period backwards (late or out-of-order delivery).
    if (!event.currentEnd) return {};
    if (sub.currentPeriodEnd && event.currentEnd.getTime() < sub.currentPeriodEnd.getTime()) {
      return {};
    }
    return {
      currentPeriodStart: event.currentStart ?? sub.currentPeriodStart,
      currentPeriodEnd: event.currentEnd,
    };
  };
  const grace = () => sub.graceUntil ?? new Date(now.getTime() + graceDays * DAY);

  switch (event.kind) {
    case 'activated':
    case 'charged':
      return {
        status: 'active',
        graceUntil: null,
        cancelledAt: null,
        cancelAtPeriodEnd: false,
        ...periods(),
        providerStatus,
      };
    case 'payment_failed':
    case 'halted':
      if (sub.status === 'cancelled' || sub.status === 'expired') return { providerStatus };
      return { status: 'past_due', graceUntil: grace(), providerStatus };
    case 'cancelled':
      return {
        status: 'cancelled',
        cancelledAt: sub.cancelledAt ?? now,
        cancelAtPeriodEnd: false,
        providerStatus,
      };
    case 'completed':
      return { status: 'expired', providerStatus };
    default:
      return providerStatus ? { providerStatus } : null;
  }
}
