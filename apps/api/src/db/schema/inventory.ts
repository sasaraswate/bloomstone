import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { calendarFeeds } from './calendar.js';
import { dateRange, id, tenantId, timestamps } from './common.js';
import { maintenanceTasks } from './operations.js';
import { units } from './properties.js';
import { users } from './tenancy.js';

export const blockType = pgEnum('block_type', ['owner', 'maintenance', 'external', 'hold']);
export const blockStatus = pgEnum('block_status', ['active', 'cancelled']);

/**
 * Inventory blocks over nights [start_date, end_date).
 * - owner / maintenance / hold: claim inventory exclusively (conflict with confirmed stays).
 * - external: created from an iCal import. They do NOT claim inventory; an external block
 *   overlapping a confirmed booking is a possible double booking to surface, not to reject.
 */
export const inventoryBlocks = pgTable(
  'inventory_blocks',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    blockType: blockType('block_type').notNull(),
    status: blockStatus('status').notNull().default('active'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    nights: dateRange('nights').generatedAlwaysAs(sql`daterange(start_date, end_date, '[)')`),
    reason: text('reason'),
    calendarFeedId: uuid('calendar_feed_id'),
    externalUid: text('external_uid'),
    externalSummary: text('external_summary'),
    maintenanceTaskId: uuid('maintenance_task_id'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'inventory_blocks_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'inventory_blocks_feed_fk',
      columns: [t.tenantId, t.calendarFeedId],
      foreignColumns: [calendarFeeds.tenantId, calendarFeeds.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'inventory_blocks_maintenance_fk',
      columns: [t.tenantId, t.maintenanceTaskId],
      foreignColumns: [maintenanceTasks.tenantId, maintenanceTasks.id],
    }).onDelete('restrict'),
    unique('inventory_blocks_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('inventory_blocks_feed_uid_key')
      .on(t.calendarFeedId, t.externalUid)
      .where(sql`${t.calendarFeedId} is not null`),
    index('inventory_blocks_unit_dates_idx').on(t.tenantId, t.unitId, t.startDate, t.endDate),
    check('inventory_blocks_dates', sql`${t.endDate} > ${t.startDate}`),
    check(
      'inventory_blocks_external_source',
      sql`(${t.blockType} = 'external') = (${t.calendarFeedId} is not null and ${t.externalUid} is not null)`,
    ),
  ],
);

/** Per-unit, per-date manual availability switch and stay restrictions. */
export const dailyAvailability = pgTable(
  'daily_availability',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    date: date('date').notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    minStay: smallint('min_stay'),
    maxStay: smallint('max_stay'),
    closedToArrival: boolean('closed_to_arrival').notNull().default(false),
    closedToDeparture: boolean('closed_to_departure').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'daily_availability_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('cascade'),
    unique('daily_availability_unit_date_key').on(t.tenantId, t.unitId, t.date),
    check(
      'daily_availability_stay',
      sql`(${t.minStay} is null or ${t.minStay} >= 1) and (${t.maxStay} is null or ${t.maxStay} >= coalesce(${t.minStay}, 1))`,
    ),
  ],
);

/**
 * Nights claimed exclusively on a unit. Maintained ONLY by database triggers on bookings and
 * inventory_blocks (the app role cannot write here). An exclusion constraint (added in SQL
 * migration 0003) rejects any two claims on the same unit with overlapping nights, which
 * makes double booking impossible even under concurrent requests.
 */
export const inventoryClaims = pgTable(
  'inventory_claims',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    nights: dateRange('nights').notNull(),
    bookingId: uuid('booking_id'),
    blockId: uuid('block_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'inventory_claims_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'inventory_claims_booking_fk',
      columns: [t.tenantId, t.bookingId],
      foreignColumns: [bookings.tenantId, bookings.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'inventory_claims_block_fk',
      columns: [t.tenantId, t.blockId],
      foreignColumns: [inventoryBlocks.tenantId, inventoryBlocks.id],
    }).onDelete('cascade'),
    uniqueIndex('inventory_claims_booking_key')
      .on(t.bookingId)
      .where(sql`${t.bookingId} is not null`),
    uniqueIndex('inventory_claims_block_key')
      .on(t.blockId)
      .where(sql`${t.blockId} is not null`),
    check('inventory_claims_one_source', sql`num_nonnulls(${t.bookingId}, ${t.blockId}) = 1`),
  ],
);
