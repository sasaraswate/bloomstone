import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currency, id, money, tenantId, timestamps } from './common.js';
import { tenants } from './tenancy.js';

/** Competitors entered by the tenant. No scraping: data comes from manual entry or CSV. */
export const competitorProperties = pgTable(
  'competitor_properties',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    publicUrl: text('public_url'),
    city: text('city'),
    locality: text('locality'),
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    propertyType: text('property_type'),
    bedrooms: smallint('bedrooms'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    unique('competitor_properties_tenant_id_id_key').on(t.tenantId, t.id),
    index('competitor_properties_tenant_idx').on(t.tenantId, t.isActive),
  ],
);

export const competitorRates = pgTable(
  'competitor_rates',
  {
    id: id(),
    tenantId: tenantId(),
    competitorPropertyId: uuid('competitor_property_id').notNull(),
    stayDate: date('stay_date').notNull(),
    nightlyRate: money('nightly_rate').notNull(),
    currency: currency().notNull(),
    minStay: smallint('min_stay'),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
    source: text('source').notNull(),
    importBatchId: uuid('import_batch_id'),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'competitor_rates_property_fk',
      columns: [t.tenantId, t.competitorPropertyId],
      foreignColumns: [competitorProperties.tenantId, competitorProperties.id],
    }).onDelete('cascade'),
    unique('competitor_rates_observation_key').on(
      t.tenantId,
      t.competitorPropertyId,
      t.stayDate,
      t.capturedAt,
      t.source,
    ),
    index('competitor_rates_date_idx').on(t.tenantId, t.stayDate),
    check(
      'competitor_rates_positive',
      sql`${t.nightlyRate} > 0 and (${t.minStay} is null or ${t.minStay} >= 1)`,
    ),
  ],
);

/**
 * Market metrics from an authorised provider or manual entry, always with provenance.
 * Never fabricated estimates (playbook Prompt 10).
 */
export const marketData = pgTable(
  'market_data',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    provider: text('provider').notNull(),
    marketKey: text('market_key').notNull(),
    metric: text('metric').notNull(),
    periodDate: date('period_date').notNull(),
    value: numeric('value', { precision: 16, scale: 4 }).notNull(),
    currency: currency(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    provenance: jsonb('provenance').notNull(),
    ...timestamps,
  },
  (t) => [
    unique('market_data_observation_key').on(
      t.tenantId,
      t.provider,
      t.marketKey,
      t.metric,
      t.periodDate,
      t.fetchedAt,
    ),
    index('market_data_lookup_idx').on(t.tenantId, t.marketKey, t.metric, t.periodDate),
  ],
);
