import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { todayIn } from '../bookings/dates.js';
import { toCsv } from '../common/csv.js';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { expenses, properties, units, users } from '../db/schema/index.js';
import { can } from '../auth/permissions.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import { insertDemoExpenses } from './demo-expenses.js';
import {
  EXPENSE_CATEGORY_LABELS,
  type CreateExpenseInput,
  type ExpenseCategory,
  type ListExpensesQuery,
  type UpdateExpenseInput,
} from './schemas.js';

type Expense = typeof expenses.$inferSelect;

const MAX_DAYS_AHEAD = 366;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Whether the actor sees every expense in the workspace, or only those they added. */
export const seesAllExpenses = (actor: Actor) => can(actor.role, 'finance.read');
/** Whether the actor may change or delete expenses other members added. */
const changesAnyExpense = (actor: Actor) => can(actor.role, 'finance.write');

/**
 * Property expenses (playbook Prompt 12; Expenses tab). Amounts are positive, in the
 * property's currency, dated with a local date. Staff (expenses.record) record them and see,
 * change and delete only their own; owners, admins and managers see all (finance.read);
 * owners and admins change any (finance.write). Someone else's expense reads as not found.
 * Deleting is an explicit action recorded in the audit log with the deleted values.
 */
@Injectable()
export class ExpensesService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx));
  }

  categories() {
    return Object.entries(EXPENSE_CATEGORY_LABELS).map(([key, label]) => ({ key, label }));
  }

  /** Loads an expense the actor may change: any for finance.write, otherwise their own. */
  private async load(tx: Transaction, actor: Actor, id: string): Promise<Expense> {
    const [e] = await tx
      .select()
      .from(expenses)
      .where(and(eq(expenses.tenantId, actor.tenantId), eq(expenses.id, id)));
    if (!e || (!changesAnyExpense(actor) && e.createdByUserId !== actor.actorUserId)) {
      throw new ApiError('NOT_FOUND', 'Expense not found');
    }
    return e;
  }

  /** Checks property, unit and currency; returns the values to store. */
  private async place(
    tx: Transaction,
    actor: Actor,
    v: { propertyId: string; unitId: string | null; currency?: string; expenseDate: string },
  ) {
    const [p] = await tx
      .select()
      .from(properties)
      .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, v.propertyId)));
    if (!p) {
      throw new ApiError('VALIDATION_FAILED', 'Check the expense', [
        { path: 'propertyId', message: 'property not found' },
      ]);
    }
    if (v.unitId) {
      const [u] = await tx
        .select({ id: units.id })
        .from(units)
        .where(
          and(
            eq(units.tenantId, actor.tenantId),
            eq(units.propertyId, p.id),
            eq(units.id, v.unitId),
          ),
        );
      if (!u) {
        throw new ApiError('VALIDATION_FAILED', 'Check the expense', [
          { path: 'unitId', message: 'unit not found in this property' },
        ]);
      }
    }
    if (v.currency && v.currency !== p.currency) {
      throw new ApiError('VALIDATION_FAILED', 'Check the expense', [
        {
          path: 'currency',
          message: `${p.name} uses ${p.currency}; record expenses in ${p.currency}`,
        },
      ]);
    }
    if (v.expenseDate > addDays(todayIn(p.timeZone), MAX_DAYS_AHEAD)) {
      throw new ApiError('VALIDATION_FAILED', 'Check the expense', [
        { path: 'expenseDate', message: 'at most a year ahead' },
      ]);
    }
    return { currency: p.currency };
  }

  /** Expense rows the actor may see (all with finance.read, otherwise their own). */
  private async rows(tx: Transaction, actor: Actor, where: SQL[]) {
    const scope = seesAllExpenses(actor) ? [] : [eq(expenses.createdByUserId, actor.actorUserId)];
    return tx
      .select({
        id: expenses.id,
        propertyId: expenses.propertyId,
        propertyName: properties.name,
        unitId: expenses.unitId,
        unitCode: units.code,
        category: expenses.category,
        amount: expenses.amount,
        currency: expenses.currency,
        expenseDate: expenses.expenseDate,
        vendor: expenses.vendor,
        notes: expenses.notes,
        receiptRef: expenses.receiptRef,
        isDemo: expenses.isDemo,
        createdByUserId: expenses.createdByUserId,
        createdByName: users.displayName,
        createdAt: expenses.createdAt,
        updatedAt: expenses.updatedAt,
      })
      .from(expenses)
      .innerJoin(
        properties,
        and(eq(properties.tenantId, expenses.tenantId), eq(properties.id, expenses.propertyId)),
      )
      .leftJoin(units, and(eq(units.tenantId, expenses.tenantId), eq(units.id, expenses.unitId)))
      .leftJoin(users, eq(users.id, expenses.createdByUserId))
      .where(and(eq(expenses.tenantId, actor.tenantId), ...scope, ...where))
      .orderBy(desc(expenses.expenseDate), asc(properties.name), desc(expenses.createdAt));
  }

  list(actor: Actor, q: ListExpensesQuery) {
    return this.run(actor, async (tx) => {
      const where: SQL[] = [gte(expenses.expenseDate, q.from), lte(expenses.expenseDate, q.to)];
      if (q.propertyId) where.push(eq(expenses.propertyId, q.propertyId));
      if (q.category) where.push(eq(expenses.category, q.category));
      const items = await this.rows(tx, actor, where);
      // Totals per currency and category (never adding different currencies together).
      const totals = new Map<string, Map<string, bigint>>();
      for (const e of items) {
        const byCat = totals.get(e.currency) ?? new Map<string, bigint>();
        const paise = BigInt(e.amount.replace('.', ''));
        byCat.set(e.category, (byCat.get(e.category) ?? 0n) + paise);
        totals.set(e.currency, byCat);
      }
      const fmt = (n: bigint) => {
        const s = n.toString().padStart(3, '0');
        return `${s.slice(0, -2)}.${s.slice(-2)}`;
      };
      return {
        /** 'all': every member's expenses; 'mine': only the ones this member added. */
        scope: seesAllExpenses(actor) ? ('all' as const) : ('mine' as const),
        items,
        totals: [...totals.entries()].map(([currency, byCat]) => ({
          currency,
          total: fmt([...byCat.values()].reduce((a, b) => a + b, 0n)),
          byCategory: [...byCat.entries()]
            .map(([category, amount]) => ({ category, amount: fmt(amount) }))
            .sort((a, b) => a.category.localeCompare(b.category)),
        })),
        categories: this.categories(),
      };
    });
  }

  async csv(actor: Actor, q: ListExpensesQuery) {
    const { items } = await this.list(actor, q);
    return toCsv([
      [
        'Date',
        'Property',
        'Unit',
        'Category',
        'Amount',
        'Currency',
        'Vendor',
        'Receipt',
        'Notes',
        'Added by',
      ],
      ...items.map((e) => [
        e.expenseDate,
        e.propertyName,
        e.unitCode,
        EXPENSE_CATEGORY_LABELS[e.category as ExpenseCategory],
        e.amount,
        e.currency,
        e.vendor,
        e.receiptRef,
        e.notes,
        e.createdByName,
      ]),
    ]);
  }

  get(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const [row] = await this.rows(tx, actor, [eq(expenses.id, id)]);
      if (!row) throw new ApiError('NOT_FOUND', 'Expense not found');
      return row;
    });
  }

  create(actor: Actor, input: CreateExpenseInput) {
    return this.run(actor, async (tx) => {
      const { currency } = await this.place(tx, actor, {
        propertyId: input.propertyId,
        unitId: input.unitId ?? null,
        currency: input.currency,
        expenseDate: input.expenseDate,
      });
      const [e] = await tx
        .insert(expenses)
        .values({
          tenantId: actor.tenantId,
          propertyId: input.propertyId,
          unitId: input.unitId ?? null,
          category: input.category,
          amount: input.amount,
          currency,
          expenseDate: input.expenseDate,
          vendor: input.vendor ?? null,
          notes: input.notes ?? null,
          receiptRef: input.receiptRef ?? null,
          createdByUserId: actor.actorUserId,
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'expense.created',
        entityType: 'expense',
        entityId: e!.id,
        after: e,
      });
      const [row] = await this.rows(tx, actor, [eq(expenses.id, e!.id)]);
      return row!;
    });
  }

  update(actor: Actor, id: string, input: UpdateExpenseInput) {
    return this.run(actor, async (tx) => {
      const before = await this.load(tx, actor, id);
      const propertyId = input.propertyId ?? before.propertyId;
      // Moving to another property clears a unit that belonged to the old one.
      const unitId =
        input.unitId !== undefined
          ? input.unitId
          : propertyId === before.propertyId
            ? before.unitId
            : null;
      const expenseDate = input.expenseDate ?? before.expenseDate;
      const { currency } = await this.place(tx, actor, {
        propertyId,
        unitId,
        currency: input.currency,
        expenseDate,
      });
      const [after] = await tx
        .update(expenses)
        .set({
          propertyId,
          unitId,
          currency,
          expenseDate,
          ...(input.category !== undefined && { category: input.category }),
          ...(input.amount !== undefined && { amount: input.amount }),
          ...(input.vendor !== undefined && { vendor: input.vendor }),
          ...(input.notes !== undefined && { notes: input.notes }),
          ...(input.receiptRef !== undefined && { receiptRef: input.receiptRef }),
          updatedAt: new Date(),
        })
        .where(and(eq(expenses.tenantId, actor.tenantId), eq(expenses.id, id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'expense.updated',
        entityType: 'expense',
        entityId: id,
        before,
        after,
      });
      const [row] = await this.rows(tx, actor, [eq(expenses.id, id)]);
      return row!;
    });
  }

  remove(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const before = await this.load(tx, actor, id);
      await tx
        .delete(expenses)
        .where(and(eq(expenses.tenantId, actor.tenantId), eq(expenses.id, id)));
      await recordAudit(tx, actor, {
        action: 'expense.deleted',
        entityType: 'expense',
        entityId: id,
        before,
      });
      return { deleted: true };
    });
  }

  loadSample(actor: Actor) {
    return this.run(actor, async (tx) => {
      const r = await insertDemoExpenses(tx, actor.tenantId, actor.actorUserId);
      if (r.created) {
        await recordAudit(tx, actor, {
          action: 'expense.sample_loaded',
          entityType: 'tenant',
          entityId: actor.tenantId,
          after: { created: r.created },
        });
      }
      return r;
    });
  }
}
