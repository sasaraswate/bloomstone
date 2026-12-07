import type { FeatureKey, Standing, SubscriptionStatus } from './me';

/** Shapes of GET /api/v1/billing and the super-admin API (apps/api/src/billing, platform). */
export type Interval = 'monthly' | 'annual';

export interface PlanLimits {
  properties: number | null;
  units: number | null;
  users: number | null;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  limits: PlanLimits;
  features: Record<FeatureKey, boolean>;
  currency: string;
  monthlyPrice: string | null;
  annualPrice: string | null;
  isActive: boolean;
  sortOrder: number;
  payable: Record<Interval, boolean>;
}

export interface Subscription {
  id: string;
  planId: string;
  planCode: string;
  planName: string;
  status: SubscriptionStatus;
  billingInterval: Interval;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  cancelledAt: string | null;
  provider: string | null;
  providerSubscriptionId: string | null;
  providerStatus: string | null;
  standing: Standing;
}

export interface Usage {
  properties: number;
  units: number;
  users: number;
}

export interface Invoice {
  id: string;
  number: string;
  status: 'draft' | 'issued' | 'paid' | 'void' | 'failed';
  currency: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  periodStart: string | null;
  periodEnd: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  provider: string | null;
}

export interface ThirdPartyCost {
  service: string;
  paidTo: string;
  cost: string;
  when: string;
}

export interface BillingOverview {
  subscription: Subscription | null;
  standing: Standing;
  currentPlan: Plan | null;
  usage: Usage;
  plans: Plan[];
  invoices: Invoice[];
  pendingCheckouts: {
    id: string;
    planId: string;
    interval: Interval;
    checkoutUrl: string | null;
    createdAt: string;
  }[];
  provider: { key: string; name: string; mode: 'test' } | null;
  graceDays: number;
  thirdPartyCosts: ThirdPartyCost[];
}

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  market_intelligence: 'Market intelligence',
  channel_manager: 'OTA channel connections',
};

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'Free trial',
  active: 'Active',
  past_due: 'Payment overdue',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export const STATUS_VARIANTS: Record<
  SubscriptionStatus,
  'success' | 'primary' | 'warning' | 'destructive' | 'outline'
> = {
  trialing: 'primary',
  active: 'success',
  past_due: 'warning',
  cancelled: 'outline',
  expired: 'destructive',
};

export const INVOICE_STATUS_LABELS: Record<Invoice['status'], string> = {
  draft: 'Draft',
  issued: 'Issued',
  paid: 'Paid',
  void: 'Void',
  failed: 'Payment failed',
};

export const LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  properties: 'Properties',
  units: 'Units',
  users: 'Users',
};

/** "5" or "Unlimited". */
export function limitText(n: number | null): string {
  return n === null ? 'Unlimited' : String(n);
}

/** Share of a limit in use, 0–100, or null when unlimited. */
export function usagePercent(used: number, max: number | null): number | null {
  if (max === null) return null;
  if (max <= 0) return 100;
  return Math.min(100, Math.round((used / max) * 100));
}

export function priceFor(plan: Plan, interval: Interval): string | null {
  return interval === 'annual' ? plan.annualPrice : plan.monthlyPrice;
}

/** Problems that would block moving to `plan` with today's usage. */
export function overLimits(plan: Plan, usage: Usage): string[] {
  return (Object.keys(LIMIT_LABELS) as (keyof PlanLimits)[])
    .filter((k) => plan.limits[k] !== null && usage[k] > (plan.limits[k] as number))
    .map((k) => `${usage[k]} ${k} in use, ${plan.name} allows ${plan.limits[k]}`);
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const inDays = (n: number | null) =>
  n === null ? '' : n === 0 ? ' today' : n === 1 ? ' tomorrow' : ` in ${n} days`;

export type Tone = 'info' | 'warning' | 'error';

/**
 * What the app-wide banner and the billing page say about the workspace's standing, or null
 * when there is nothing to say (a paid, healthy subscription; a trial with more than a week).
 */
export function standingNotice(
  s: Standing,
  opts: { always?: boolean } = {},
): { tone: Tone; title: string; text: string } | null {
  const when = s.until ? fmtDate(s.until) : null;
  switch (s.reason) {
    case 'trial':
      if (!opts.always && (s.daysLeft === null || s.daysLeft > 7)) return null;
      return {
        tone: s.daysLeft !== null && s.daysLeft <= 3 ? 'warning' : 'info',
        title: `Free trial ends${inDays(s.daysLeft)}`,
        text: when
          ? `Your trial runs until ${when}. Choose a plan to keep adding and changing data afterwards.`
          : 'You are on a free trial.',
      };
    case 'grace':
      return {
        tone: 'warning',
        title: 'Payment failed',
        text: `The last payment did not go through. Everything keeps working until ${when ?? 'the grace period ends'}; update the payment to avoid read-only mode.`,
      };
    case 'cancelled':
      if (s.access === 'full') {
        return {
          tone: 'info',
          title: 'Subscription cancelled',
          text: when
            ? `You can keep using everything until ${when}.`
            : 'The subscription is cancelled.',
        };
      }
      return readOnly('The subscription was cancelled.');
    case 'ending':
      return opts.always
        ? { tone: 'info', title: 'Ends at period end', text: `Access continues until ${when}.` }
        : null;
    case 'trial_ended':
      return readOnly('The free trial has ended.');
    case 'grace_ended':
      return readOnly('Payment is overdue and the grace period has ended.');
    case 'expired':
      return readOnly('The subscription has expired.');
    default:
      return null;
  }
}

function readOnly(why: string) {
  return {
    tone: 'error' as const,
    title: 'Workspace is read-only',
    text: `${why} You can still view and export everything; nothing is deleted. Choose a plan to make changes again.`,
  };
}

// ------------------------------------------------------------------ super-admin

export interface AdminTenantRow {
  id: string;
  name: string;
  slug: string;
  isDemo: boolean;
  tenantStatus: string;
  createdAt: string;
  owners: string[];
  usage: Usage;
  subscription: Subscription | null;
  standing: Standing;
}

export interface AdminTenantList {
  items: AdminTenantRow[];
  counts: Record<string, number>;
}

export interface AdminTenantDetail extends Omit<AdminTenantRow, 'owners'> {
  members: { name: string; email: string; role: string }[];
  notes: string | null;
  history: Subscription[];
  invoices: Pick<
    Invoice,
    'id' | 'number' | 'status' | 'currency' | 'total' | 'paidAt' | 'issuedAt'
  >[];
  paymentEvents: { id: string; eventType: string; outcome: string; receivedAt: string }[];
  audit: { action: string; createdAt: string; after: unknown; actorUserId: string | null }[];
  plans: Plan[];
}

export interface AdminPlan extends Plan {
  providerPlanIds: { razorpay?: Partial<Record<Interval, string>> };
  liveSubscriptions: number;
}

/** Manual status changes a super-admin may make (apps/api/src/billing/standing.ts). */
export const ADMIN_TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  trialing: ['active', 'expired', 'cancelled'],
  active: ['past_due', 'cancelled', 'expired'],
  past_due: ['active', 'cancelled', 'expired'],
  cancelled: ['trialing', 'active', 'expired'],
  expired: ['trialing', 'active'],
};

/** <input type="datetime-local"> value (local time) for an ISO instant, or ''. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** ISO instant from a datetime-local value, or null when empty. */
export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
