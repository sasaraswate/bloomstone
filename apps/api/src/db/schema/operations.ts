import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { currency, id, money, tenantId, timestamps } from './common.js';
import { properties, units } from './properties.js';
import { users } from './tenancy.js';

export const expenseCategory = pgEnum('expense_category', [
  'rent',
  'utilities',
  'cleaning',
  'toiletries',
  'marketing',
  'maintenance',
  'commissions',
  'other',
]);

export const expenses = pgTable(
  'expenses',
  {
    id: id(),
    tenantId: tenantId(),
    propertyId: uuid('property_id').notNull(),
    unitId: uuid('unit_id'),
    category: expenseCategory('category').notNull(),
    amount: money('amount').notNull(),
    currency: currency().notNull(),
    expenseDate: date('expense_date').notNull(),
    vendor: text('vendor'),
    notes: text('notes'),
    receiptRef: text('receipt_ref'),
    /** Example rows from the demo seed or "Load sample expenses"; editable like any other. */
    isDemo: boolean('is_demo').notNull().default(false),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'expenses_property_fk',
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'expenses_unit_fk',
      columns: [t.tenantId, t.propertyId, t.unitId],
      foreignColumns: [units.tenantId, units.propertyId, units.id],
    }).onDelete('restrict'),
    index('expenses_tenant_date_idx').on(t.tenantId, t.expenseDate),
    index('expenses_property_idx').on(t.tenantId, t.propertyId, t.expenseDate),
    check('expenses_amount_positive', sql`${t.amount} > 0`),
    check('expenses_vendor_length', sql`${t.vendor} is null or length(${t.vendor}) <= 120`),
  ],
);

export const housekeepingTaskType = pgEnum('housekeeping_task_type', [
  'checkout_clean',
  'deep_clean',
  'inspection',
  'other',
]);
export const housekeepingStatus = pgEnum('housekeeping_status', [
  'pending',
  'assigned',
  'in_progress',
  'completed',
  'inspected',
  'cancelled',
]);

export const housekeepingTasks = pgTable(
  'housekeeping_tasks',
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid('unit_id').notNull(),
    bookingId: uuid('booking_id'),
    taskType: housekeepingTaskType('task_type').notNull(),
    status: housekeepingStatus('status').notNull().default('pending'),
    dueDate: date('due_date').notNull(),
    dueBy: timestamp('due_by', { withTimezone: true }),
    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    notes: text('notes'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    inspectedAt: timestamp('inspected_at', { withTimezone: true }),
    inspectedByUserId: uuid('inspected_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /** NULL for checkout cleans created automatically from a booking (database trigger). */
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'housekeeping_tasks_unit_fk',
      columns: [t.tenantId, t.unitId],
      foreignColumns: [units.tenantId, units.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'housekeeping_tasks_booking_fk',
      columns: [t.tenantId, t.bookingId],
      foreignColumns: [bookings.tenantId, bookings.id],
    }).onDelete('restrict'),
    // Repeated booking events/webhooks can never create a second checkout clean.
    uniqueIndex('housekeeping_one_checkout_clean_per_booking')
      .on(t.bookingId)
      .where(sql`${t.taskType} = 'checkout_clean' and ${t.bookingId} is not null`),
    index('housekeeping_tasks_due_idx').on(t.tenantId, t.dueDate, t.status),
    index('housekeeping_tasks_assignee_idx').on(t.tenantId, t.assignedToUserId, t.status),
    check(
      'housekeeping_checkout_clean_booking',
      sql`${t.taskType} <> 'checkout_clean' or ${t.bookingId} is not null`,
    ),
  ],
);

export const maintenancePriority = pgEnum('maintenance_priority', [
  'low',
  'medium',
  'high',
  'urgent',
]);
export const maintenanceStatus = pgEnum('maintenance_status', [
  'open',
  'in_progress',
  'resolved',
  'cancelled',
]);

export const maintenanceTasks = pgTable(
  'maintenance_tasks',
  {
    id: id(),
    tenantId: tenantId(),
    propertyId: uuid('property_id').notNull(),
    unitId: uuid('unit_id'),
    title: text('title').notNull(),
    description: text('description'),
    priority: maintenancePriority('priority').notNull().default('medium'),
    status: maintenanceStatus('status').notNull().default('open'),
    reportedByUserId: uuid('reported_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    dueDate: date('due_date'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'maintenance_tasks_property_fk',
      columns: [t.tenantId, t.propertyId],
      foreignColumns: [properties.tenantId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'maintenance_tasks_unit_fk',
      columns: [t.tenantId, t.propertyId, t.unitId],
      foreignColumns: [units.tenantId, units.propertyId, units.id],
    }).onDelete('restrict'),
    unique('maintenance_tasks_tenant_id_id_key').on(t.tenantId, t.id),
    index('maintenance_tasks_status_idx').on(t.tenantId, t.status, t.priority),
  ],
);
