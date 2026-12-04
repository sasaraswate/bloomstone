import { sql } from 'drizzle-orm';
import { char, customType, numeric, timestamp, uuid } from 'drizzle-orm/pg-core';

/** created_at / updated_at, both timestamptz (UTC instants). */
export const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const id = () => uuid('id').primaryKey().defaultRandom();
export const tenantId = () => uuid('tenant_id').notNull();

/** Money: exact decimal, returned to TypeScript as a string (never a float). ADR 0004. */
export const money = (name: string) => numeric(name, { precision: 14, scale: 2 });

/** ISO-4217 currency code, e.g. INR. */
export const currency = (name = 'currency') => char(name, { length: 3 });

/** PostgreSQL daterange; stays and blocks use '[start, end)' (end date exclusive). */
export const dateRange = customType<{ data: string; driverData: string }>({
  dataType: () => 'daterange',
});

export const nightsRange = (startCol: string, endCol: string) =>
  sql.raw(`daterange(${startCol}, ${endCol}, '[)')`);
