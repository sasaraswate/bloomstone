import { DownloadIcon } from 'lucide-react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ExpensesManager } from '@/components/reports/expenses-manager';
import { SectionTabs } from '@/components/reports/section-tabs';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { formatMoney } from '@/lib/properties';
import {
  categoryLabel,
  EXPENSE_CATEGORIES,
  isDate,
  presetRange,
  REPORT_TABS,
  reportQuery,
  type ExpenseList,
} from '@/lib/reports';

export const metadata: Metadata = { title: 'Expenses' };

interface UnitRow {
  id: string;
  code: string;
  name: string;
  propertyId: string;
  propertyName: string;
}

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasPermission(me, 'expenses.record')) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Expenses</h1>
        <Alert>Expenses are available to owners, admins, managers and operations staff.</Alert>
      </div>
    );
  }
  const seesAll = hasPermission(me, 'finance.read');
  const canChangeAny = hasPermission(me, 'finance.write');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const { today } = await apiServer<{ today: string }>('/bookings/summary');
  let { from, to } = presetRange('this-month', today);
  if (isDate(one(sp.from)) && isDate(one(sp.to)) && one(sp.to) >= one(sp.from)) {
    from = one(sp.from);
    to = one(sp.to);
  }
  const propertyId = /^[0-9a-f-]{36}$/.test(one(sp.propertyId)) ? one(sp.propertyId) : '';
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(one(sp.category))
    ? one(sp.category)
    : '';
  const query = reportQuery({ from, to, propertyId, category });
  const [list, unitsRes, propertiesRes] = await Promise.all([
    apiServer<ExpenseList>(`/expenses${query}`),
    apiServer<{ items: UnitRow[] }>('/units?status=current&pageSize=100'),
    apiServer<{ items: { id: string; name: string; currency: string; status: string }[] }>(
      '/properties?status=active&pageSize=100',
    ),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Expenses</h1>
        <p className="text-sm text-muted-foreground">
          {seesAll
            ? 'What each property costs to run, recorded by everyone in the workspace. Used for contribution and operating profit in reports.'
            : 'Record what you spend on a property. You see only the expenses you added.'}
        </p>
      </div>
      {hasPermission(me, 'reports.read') ? (
        <SectionTabs label="Reports sections" tabs={REPORT_TABS} active="/expenses" />
      ) : null}

      <Card>
        <CardContent className="pt-6">
          <form
            action="/expenses"
            className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5"
            aria-label="Filter expenses"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor="from" className="text-xs font-medium">
                From
              </label>
              <Input id="from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="to" className="text-xs font-medium">
                To (inclusive)
              </label>
              <Input id="to" name="to" type="date" defaultValue={to} required />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="propertyId" className="text-xs font-medium">
                Property
              </label>
              <Select id="propertyId" name="propertyId" defaultValue={propertyId}>
                <option value="">All properties</option>
                {propertiesRes.items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="category" className="text-xs font-medium">
                Category
              </label>
              <Select id="category" name="category" defaultValue={category}>
                <option value="">All categories</option>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" variant="secondary" className="flex-1">
                Filter
              </Button>
              <Button asChild variant="outline" aria-label="Download CSV">
                <a
                  href={`/api/v1/expenses${reportQuery({ from, to, propertyId, category, format: 'csv' })}`}
                  download
                >
                  <DownloadIcon aria-hidden="true" /> CSV
                </a>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {list.totals.length ? (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {list.totals.map((t) => (
            <div key={t.currency} className="flex flex-col gap-1 rounded-lg border bg-card p-4">
              <dt className="text-sm text-muted-foreground">Total ({t.currency})</dt>
              <dd className="text-2xl font-semibold tabular-nums">
                {formatMoney(t.total, t.currency)}
              </dd>
              <dd className="text-xs text-muted-foreground">
                {t.byCategory
                  .map((c) => `${categoryLabel(c.category)} ${formatMoney(c.amount, t.currency)}`)
                  .join(' · ')}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <ExpensesManager
        items={list.items}
        canAdd
        canChangeAny={canChangeAny}
        currentUserId={me.user.id}
        showAddedBy={list.scope === 'all'}
        today={today}
        properties={propertiesRes.items.map((p) => ({
          id: p.id,
          name: p.name,
          currency: p.currency,
        }))}
        units={unitsRes.items}
      />
    </div>
  );
}
