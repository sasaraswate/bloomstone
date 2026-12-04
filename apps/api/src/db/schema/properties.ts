import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currency, id, money, tenantId, timestamps } from './common.js';
import { tenants } from './tenancy.js';

/** Properties and units are archived, never hard-deleted, so history stays intact. */
export const propertyStatus = pgEnum('property_status', ['active', 'archived']);

export const properties = pgTable(
  'properties',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    description: text('description'),
    addressLine1: text('address_line1'),
    addressLine2: text('address_line2'),
    city: text('city').notNull(),
    state: text('state'),
    countryCode: char('country_code', { length: 2 }).notNull(),
    postalCode: text('postal_code'),
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    timeZone: text('time_zone').notNull(),
    currency: currency().notNull(),
    checkInTime: time('check_in_time').notNull().default('14:00'),
    checkOutTime: time('check_out_time').notNull().default('11:00'),
    houseRules: text('house_rules'),
    status: propertyStatus('status').notNull().default('active'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    unique('properties_tenant_id_id_key').on(t.tenantId, t.id),
    unique('properties_tenant_code_key').on(t.tenantId, t.code),
    index('properties_tenant_status_idx').on(t.tenantId, t.status),
    check('properties_lat_range', sql`${t.latitude} is null or ${t.latitude} between -90 and 90`),
    check(
      'properties_lng_range',
      sql`${t.longitude} is null or ${t.longitude} between -180 and 180`,
    ),
    check(
      'properties_archived_consistent',
      sql`(${t.status} = 'archived') = (${t.archivedAt} is not null)`,
    ),
  ],
);

export const unitType = pgEnum('unit_type', [
  'studio',
  '1bhk',
  '2bhk',
  '3bhk',
  '4bhk_plus',
  'villa',
  'room',
  'other',
]);
export const unitStatus = pgEnum('unit_status', ['active', 'inactive', 'archived']);

export const units = pgTable(
  'units',
  {
    id: id(),
    tenantId: tenantId(),
    propertyId: uuid('property_id').notNull(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    unitType: unitType('unit_type').notNull(),
    bedrooms: smallint('bedrooms').notNull(),
    bathrooms: numeric('bathrooms', { precision: 3, scale: 1 }).notNull(),
    maxGuests: smallint('max_guests').notNull(),
    baseRate: money('base_rate').notNull(),
    minRate: money('min_rate').notNull(),
    maxRate: money('max_rate').notNull(),
    status: unitStatus('status').notNull().default('active'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'units_property_fk',
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }).onDelete('restrict'),
    unique('units_tenant_id_id_key').on(t.tenantId, t.id),
    // Lets child rows prove the unit belongs to the property they also reference.
    unique('units_tenant_property_id_key').on(t.tenantId, t.propertyId, t.id),
    unique('units_property_code_key').on(t.tenantId, t.propertyId, t.code),
    index('units_tenant_status_idx').on(t.tenantId, t.status),
    check('units_counts', sql`${t.bedrooms} >= 0 and ${t.bathrooms} >= 0 and ${t.maxGuests} >= 1`),
    check(
      'units_rates',
      sql`${t.minRate} >= 0 and ${t.minRate} <= ${t.baseRate} and ${t.baseRate} <= ${t.maxRate}`,
    ),
    check(
      'units_archived_consistent',
      sql`(${t.status} = 'archived') = (${t.archivedAt} is not null)`,
    ),
  ],
);

/** Amenity catalogue per tenant (seeded with sensible defaults). */
export const amenities = pgTable(
  'amenities',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'restrict' }),
    key: text('key').notNull(),
    label: text('label').notNull(),
    category: text('category').notNull().default('general'),
    ...timestamps,
  },
  (t) => [
    unique('amenities_tenant_id_id_key').on(t.tenantId, t.id),
    unique('amenities_tenant_key_key').on(t.tenantId, t.key),
  ],
);

export const propertyAmenities = pgTable(
  'property_amenities',
  {
    tenantId: tenantId(),
    propertyId: uuid('property_id').notNull(),
    amenityId: uuid('amenity_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'property_amenities_pk', columns: [t.tenantId, t.propertyId, t.amenityId] }),
    foreignKey({
      name: 'property_amenities_property_fk',
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'property_amenities_amenity_fk',
      columns: [t.tenantId, t.amenityId],
      foreignColumns: [amenities.tenantId, amenities.id],
    }).onDelete('cascade'),
  ],
);

export const unitAmenities = pgTable(
  'unit_amenities',
  {
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    amenityId: uuid('amenity_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'unit_amenities_pk', columns: [t.tenantId, t.unitId, t.amenityId] }),
    foreignKey({
      name: 'unit_amenities_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'unit_amenities_amenity_fk',
      columns: [t.tenantId, t.amenityId],
      foreignColumns: [amenities.tenantId, amenities.id],
    }).onDelete('cascade'),
  ],
);

/** Photo metadata only; files live in object storage once configured (placeholders until then). */
export const photos = pgTable(
  'photos',
  {
    id: id(),
    tenantId: tenantId(),
    propertyId: uuid('property_id').notNull(),
    unitId: uuid('unit_id'),
    storageKey: text('storage_key'),
    caption: text('caption'),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'photos_property_fk',
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }).onDelete('cascade'),
    // MATCH SIMPLE: checked only when unit_id is set; unit must belong to the same property.
    foreignKey({
      name: 'photos_unit_fk',
      columns: [t.tenantId, t.propertyId, t.unitId],
      foreignColumns: [units.tenantId, units.propertyId, units.id],
    }).onDelete('cascade'),
    index('photos_property_idx').on(t.tenantId, t.propertyId, t.sortOrder),
  ],
);

export const ratePlans = pgTable(
  'rate_plans',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    currency: currency().notNull(),
    minStay: smallint('min_stay').notNull().default(1),
    maxStay: smallint('max_stay'),
    cancellationPolicy: text('cancellation_policy'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'rate_plans_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('restrict'),
    unique('rate_plans_tenant_id_id_key').on(t.tenantId, t.id),
    unique('rate_plans_unit_code_key').on(t.tenantId, t.unitId, t.code),
    uniqueIndex('rate_plans_one_default_per_unit')
      .on(t.tenantId, t.unitId)
      .where(sql`${t.isDefault}`),
    check(
      'rate_plans_stay',
      sql`${t.minStay} >= 1 and (${t.maxStay} is null or ${t.maxStay} >= ${t.minStay})`,
    ),
  ],
);
