import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currency, id, money, tenantId, timestamps } from './common.js';
import { properties, units } from './properties.js';
import { users } from './tenancy.js';

export const pricingMode = pgEnum('pricing_mode', ['manual', 'assisted', 'automated']);

/** One pricing profile per unit. Automated mode is only usable with a rate-write connector. */
export const pricingProfiles = pgTable(
  'pricing_profiles',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    mode: pricingMode('mode').notNull().default('manual'),
    currency: currency().notNull(),
    roundingIncrement: money('rounding_increment').notNull().default('50'),
    useCompetitorRates: boolean('use_competitor_rates').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'pricing_profiles_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('cascade'),
    unique('pricing_profiles_unit_key').on(t.tenantId, t.unitId),
    check('pricing_profiles_rounding', sql`${t.roundingIncrement} > 0`),
  ],
);

export const pricingRuleScope = pgEnum('pricing_rule_scope', ['tenant', 'property', 'unit']);
export const pricingRuleType = pgEnum('pricing_rule_type', [
  'weekday_weekend',
  'season',
  'date_range',
  'occupancy',
  'lead_time',
  'event',
  'competitor',
  'min_stay',
  'gap_night',
]);
export const adjustmentType = pgEnum('pricing_adjustment_type', [
  'percent',
  'fixed',
  'set_price',
  'restriction',
]);

/**
 * Configurable, prioritised rules (Prompt 9 defines evaluation). `conditions` holds the
 * rule-type-specific parameters (e.g. weekdays, occupancy band, lead-time days).
 */
export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    scope: pricingRuleScope('scope').notNull(),
    propertyId: uuid('property_id'),
    unitId: uuid('unit_id'),
    ruleType: pricingRuleType('rule_type').notNull(),
    priority: integer('priority').notNull().default(100),
    adjustmentType: adjustmentType('adjustment_type').notNull(),
    adjustmentValue: numeric('adjustment_value', { precision: 12, scale: 4 }),
    conditions: jsonb('conditions').notNull().default({}),
    startDate: date('start_date'),
    endDate: date('end_date'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'pricing_rules_property_fk',
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'pricing_rules_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('cascade'),
    unique('pricing_rules_tenant_id_id_key').on(t.tenantId, t.id),
    index('pricing_rules_active_idx').on(t.tenantId, t.isActive, t.priority),
    check(
      'pricing_rules_scope_target',
      sql`(${t.scope} = 'tenant' and ${t.propertyId} is null and ${t.unitId} is null)
       or (${t.scope} = 'property' and ${t.propertyId} is not null and ${t.unitId} is null)
       or (${t.scope} = 'unit' and ${t.unitId} is not null)`,
    ),
    check(
      'pricing_rules_dates',
      sql`${t.startDate} is null or ${t.endDate} is null or ${t.endDate} >= ${t.startDate}`,
    ),
    check(
      'pricing_rules_value',
      sql`(${t.adjustmentType} = 'restriction') or ${t.adjustmentValue} is not null`,
    ),
  ],
);

export const priceSource = pgEnum('price_source', ['base', 'recommendation', 'manual_override']);

/**
 * The price per unit per night. `price` is authoritative; `recommended_price` is advisory.
 * A manual override wins until `override_expires_at`; recalculation never touches it.
 */
export const dailyPrices = pgTable(
  'daily_prices',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    date: date('date').notNull(),
    currency: currency().notNull(),
    price: money('price').notNull(),
    source: priceSource('source').notNull().default('base'),
    recommendedPrice: money('recommended_price'),
    overridePrice: money('override_price'),
    overrideExpiresAt: timestamp('override_expires_at', { withTimezone: true }),
    overrideReason: text('override_reason'),
    minStay: smallint('min_stay'),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'daily_prices_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('cascade'),
    unique('daily_prices_unit_date_key').on(t.tenantId, t.unitId, t.date),
    check(
      'daily_prices_positive',
      sql`${t.price} > 0 and coalesce(${t.recommendedPrice}, 1) > 0 and coalesce(${t.overridePrice}, 1) > 0`,
    ),
    check(
      'daily_prices_override_consistent',
      sql`(${t.source} = 'manual_override') = (${t.overridePrice} is not null)`,
    ),
  ],
);

export const pricingLogAction = pgEnum('pricing_log_action', [
  'recommended',
  'approved',
  'overridden',
  'override_expired',
  'published',
]);

/** Append-only price history and calculation trace (input snapshot, rules, explanation). */
export const pricingLogs = pgTable(
  'pricing_logs',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    date: date('date').notNull(),
    action: pricingLogAction('action').notNull(),
    currency: currency().notNull(),
    previousPrice: money('previous_price'),
    resultPrice: money('result_price').notNull(),
    appliedRuleIds: uuid('applied_rule_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    inputSnapshot: jsonb('input_snapshot').notNull(),
    explanation: text('explanation').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'pricing_logs_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('restrict'),
    index('pricing_logs_unit_date_idx').on(t.tenantId, t.unitId, t.date, t.createdAt),
  ],
);
