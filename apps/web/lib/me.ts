/** Shape of GET /api/v1/me (apps/api/src/tenancy/tenancy.controller.ts). */
export type Role = 'owner' | 'admin' | 'manager' | 'operations' | 'read_only';

export type FeatureKey = 'market_intelligence' | 'channel_manager';

/** Subscription standing (apps/api/src/billing/standing.ts). */
export interface Standing {
  status: SubscriptionStatus | null;
  effectiveStatus: SubscriptionStatus | null;
  access: 'full' | 'read_only';
  reason:
    | 'no_subscription'
    | 'trial'
    | 'trial_ended'
    | 'paid'
    | 'ending'
    | 'grace'
    | 'grace_ended'
    | 'cancelled'
    | 'expired';
  until: string | null;
  daysLeft: number | null;
}
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled' | 'expired';

export interface WorkspaceBilling {
  planCode: string | null;
  planName: string | null;
  features: Record<FeatureKey, boolean>;
  standing: Standing;
}

export interface Me {
  user: { id: string; email: string; name: string };
  /** Operator of the SaaS (super-admin), not a workspace role. */
  isPlatformAdmin?: boolean;
  workspaces: { id: string; name: string; role: Role; isDemo: boolean }[];
  currentWorkspace: {
    id: string;
    name: string;
    role: Role;
    permissions: string[];
    billing?: WorkspaceBilling | null;
  } | null;
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  operations: 'Operations',
  read_only: 'Read-only',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Everything, including billing and managing owners',
  admin: 'Everything except billing and owners',
  manager: 'Properties, bookings, pricing and reports',
  operations: 'Bookings, calendar, housekeeping and maintenance',
  read_only: 'View only',
};

export function hasPermission(me: Me | null, permission: string): boolean {
  return Boolean(me?.currentWorkspace?.permissions.includes(permission));
}

/**
 * Whether the workspace's plan includes a feature. A workspace without a subscription is
 * platform-managed and has everything. Display only: the API enforces it.
 */
export function hasFeature(me: Me | null, feature: FeatureKey): boolean {
  const billing = me?.currentWorkspace?.billing;
  if (!billing || billing.planCode === null) return true;
  return billing.features[feature] === true;
}

/** The workspace is read-only because its subscription lapsed. */
export function isReadOnly(me: Me | null): boolean {
  return me?.currentWorkspace?.billing?.standing.access === 'read_only';
}
