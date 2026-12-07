import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currency, id, money, tenantId, timestamps } from './common.js';
import { tenants, users } from './tenancy.js';

/**
 * Plan catalogue: global (not tenant-owned), edited by a super-admin through the platform role.
 * Prices are nullable until decided (PRD D-08). Limits are null = unlimited.
 * `features` holds entitlements ({ "market_intelligence": true, ... }; see billing/entitlements.ts).
 * `providerPlanIds` holds the payment provider's own plan ids, created in the provider's
 * dashboard: { "razorpay": { "monthly": "plan_…", "annual": "plan_…" } }.
 */
export const plans = pgTable(
  'plans',
  {
    id: id(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    maxProperties: integer('max_properties'),
    maxUnits: integer('max_units'),
    maxUsers: integer('max_users'),
    features: jsonb('features').notNull().default({}),
    monthlyPrice: money('monthly_price'),
    annualPrice: money('annual_price'),
    currency: currency().notNull().default('INR'),
    providerPlanIds: jsonb('provider_plan_ids').notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('plans_code_key').on(t.code),
    check(
      'plans_limits_positive',
      sql`coalesce(${t.maxProperties}, 1) > 0 and coalesce(${t.maxUnits}, 1) > 0 and coalesce(${t.maxUsers}, 1) > 0`,
    ),
    check(
      'plans_prices_non_negative',
      sql`coalesce(${t.monthlyPrice}, 0) >= 0 and coalesce(${t.annualPrice}, 0) >= 0`,
    ),
  ],
);

export const subscriptionStatus = pgEnum('subscription_status', [
  'trialing',
  'active',
  'past_due',
  'cancelled',
  'expired',
]);
export const billingInterval = pgEnum('billing_interval', ['monthly', 'annual']);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    status: subscriptionStatus('status').notNull().default('trialing'),
    billingInterval: billingInterval('billing_interval').notNull().default('monthly'),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    graceUntil: timestamp('grace_until', { withTimezone: true }),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    // Payment provider references only (e.g. Razorpay subscription id). Never card data.
    provider: text('provider'),
    providerSubscriptionId: text('provider_subscription_id'),
    // Last status the provider reported (e.g. Razorpay "halted"), for support only.
    providerStatus: text('provider_status'),
    // Super-admin note (e.g. "pilot: complimentary until June").
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [
    unique('subscriptions_tenant_id_id_key').on(t.tenantId, t.id),
    // At most one live subscription per tenant.
    uniqueIndex('subscriptions_one_live_per_tenant')
      .on(t.tenantId)
      .where(sql`${t.status} in ('trialing', 'active', 'past_due')`),
    uniqueIndex('subscriptions_provider_ref_key')
      .on(t.provider, t.providerSubscriptionId)
      .where(sql`${t.providerSubscriptionId} is not null`),
    index('subscriptions_status_idx').on(t.status),
  ],
);

export const invoiceStatus = pgEnum('invoice_status', [
  'draft',
  'issued',
  'paid',
  'void',
  'failed',
]);

/** SaaS invoices to tenants (metadata; provider holds payment details). */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    subscriptionId: uuid('subscription_id').notNull(),
    number: text('number').notNull(),
    status: invoiceStatus('status').notNull().default('draft'),
    currency: currency().notNull(),
    subtotal: money('subtotal').notNull(),
    taxAmount: money('tax_amount').notNull().default('0'),
    total: money('total').notNull(),
    periodStart: date('period_start'),
    periodEnd: date('period_end'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    provider: text('provider'),
    providerInvoiceId: text('provider_invoice_id'),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'invoices_subscription_fk',
      columns: [t.tenantId, t.subscriptionId],
      foreignColumns: [subscriptions.tenantId, subscriptions.id],
    }).onDelete('restrict'),
    uniqueIndex('invoices_number_key').on(t.number),
    uniqueIndex('invoices_provider_ref_key')
      .on(t.provider, t.providerInvoiceId)
      .where(sql`${t.providerInvoiceId} is not null`),
    index('invoices_tenant_status_idx').on(t.tenantId, t.status),
    check(
      'invoices_amounts',
      sql`${t.subtotal} >= 0 and ${t.taxAmount} >= 0 and ${t.total} = ${t.subtotal} + ${t.taxAmount}`,
    ),
  ],
);

export const checkoutStatus = pgEnum('billing_checkout_status', [
  'created',
  'completed',
  'cancelled',
  'expired',
]);

/**
 * A payment-provider checkout started by a workspace owner (e.g. a Razorpay subscription in
 * "created" state with its hosted payment link). Nothing is charged here: the provider's
 * signed webhook confirms payment and only then is the subscription changed.
 */
export const billingCheckouts = pgTable(
  'billing_checkouts',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    billingInterval: billingInterval('billing_interval').notNull(),
    provider: text('provider').notNull(),
    providerSubscriptionId: text('provider_subscription_id').notNull(),
    checkoutUrl: text('checkout_url'),
    status: checkoutStatus('status').notNull().default('created'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('billing_checkouts_provider_ref_key').on(t.provider, t.providerSubscriptionId),
    index('billing_checkouts_tenant_idx').on(t.tenantId, t.createdAt),
  ],
);

/**
 * Every payment-provider webhook received, once. The unique (provider, event_id) index is
 * what makes duplicate deliveries harmless. The payload is stored for support; providers
 * never send card numbers to webhooks, and none are stored.
 */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: id(),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    providerSubscriptionId: text('provider_subscription_id'),
    payload: jsonb('payload').notNull(),
    outcome: text('outcome').notNull().default('received'),
    error: text('error'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('payment_events_provider_event_key').on(t.provider, t.eventId),
    index('payment_events_tenant_idx').on(t.tenantId, t.receivedAt),
    check(
      'payment_events_outcome',
      sql`${t.outcome} in ('received', 'applied', 'ignored', 'failed')`,
    ),
  ],
);

/**
 * Super-admins: operators of the SaaS itself, not members of any workspace. Granted only from
 * the command line (pnpm platform:admin), never through the API.
 */
export const platformAdmins = pgTable('platform_admins', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
