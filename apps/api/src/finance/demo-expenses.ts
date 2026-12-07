import { and, eq } from 'drizzle-orm';
import { todayIn } from '../bookings/dates.js';
import type { Transaction } from '../db/client.js';
import { expenses, properties, units } from '../db/schema/index.js';
import { DEMO_EXPENSE_SEED } from '../db/seed-data.js';

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Insert the demo expenses for the demo properties that exist in this tenant. Idempotent: does
 * nothing when the tenant already has demo expenses (edited or not). Works inside a tenant
 * transaction (API) and as the owner role (seed script).
 */
export async function insertDemoExpenses(
  tx: Transaction,
  tenantId: string,
  actorUserId: string | null,
): Promise<{ created: number; skipped: boolean }> {
  const [already] = await tx
    .select({ id: expenses.id })
    .from(expenses)
    .where(and(eq(expenses.tenantId, tenantId), eq(expenses.isDemo, true)))
    .limit(1);
  if (already) return { created: 0, skipped: true };
  const props = await tx
    .select()
    .from(properties)
    .where(and(eq(properties.tenantId, tenantId), eq(properties.isDemo, true)));
  const unitRows = await tx
    .select({ id: units.id, code: units.code, propertyId: units.propertyId })
    .from(units)
    .where(and(eq(units.tenantId, tenantId), eq(units.isDemo, true)));
  const rows = [];
  for (const e of DEMO_EXPENSE_SEED) {
    const p = props.find((x) => x.code === e.propertyCode && x.status === 'active');
    if (!p) continue;
    const unit = e.unitCode
      ? unitRows.find((u) => u.code === e.unitCode && u.propertyId === p.id)
      : undefined;
    rows.push({
      tenantId,
      propertyId: p.id,
      unitId: unit?.id ?? null,
      category: e.category,
      amount: e.amount,
      currency: p.currency,
      expenseDate: addDays(todayIn(p.timeZone), e.dayOffset),
      vendor: e.vendor,
      notes: e.notes,
      isDemo: true,
      createdByUserId: actorUserId,
    });
  }
  if (rows.length) await tx.insert(expenses).values(rows);
  return { created: rows.length, skipped: false };
}
