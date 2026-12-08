import { DownloadIcon, InfoIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionTabs } from '@/components/reports/section-tabs';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { formatMoney } from '@/lib/properties';
import {
  categoryLabel,
  isDate,
  isNegative,
  periodLabel,
  PRESETS,
  presetRange,
  REPORT_TABS,
  reportQuery,
  UNAVAILABLE_LABELS,
  UNAVAILABLE_REASONS,
  type Preset,
  type ReportData,
} from '@/lib/reports';

export const metadata: Metadata = { title: 'Reports' };

const pct = (v: string | null) => (v === null ? '–' : `${v}%`);

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasPermission(me, 'reports.read')) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <Alert>Reports are available to owners, admins and managers.</Alert>
      </div>
    );
  }
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const { today } = await apiServer<{ today: string }>('/bookings/summary');
  const preset = PRESETS.some(([p]) => p === one(sp.preset)) ? (one(sp.preset) as Preset) : '';
  let { from, to } = presetRange(preset || 'this-month', today);
  if (!preset && isDate(one(sp.from)) && isDate(one(sp.to)) && one(sp.to) >= one(sp.from)) {
    from = one(sp.from);
    to = one(sp.to);
  }
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  const groupBy = one(sp.groupBy) === 'day' || (!one(sp.groupBy) && days <= 31) ? 'day' : 'month';
  const propertyId = /^[0-9a-f-]{36}$/.test(one(sp.propertyId)) ? one(sp.propertyId) : '';

  const params = { from, to, groupBy, propertyId };
  let r: ReportData;
  try {
    r = await apiServer<ReportData>(`/reports${reportQuery(params)}`);
  } catch (e) {
    // Too long a period, or a property that does not exist: fall back to this month.
    if (Object.keys(sp).length) redirect('/reports');
    throw e;
  }
  const money = (v: string | null) => (v === null ? '–' : formatMoney(v, r.currency));
  const t = r.totals;
  const exportHref = (report: string) =>
    `/api/v1/reports/export${reportQuery({ ...params, report })}`;
  const isActivePreset = (p: Preset) => {
    const x = presetRange(p, today);
    return x.from === from && x.to === to;
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="text-sm text-muted-foreground">
          Revenue, occupancy, ADR, RevPAR, channel mix and profit, worked out from your bookings,
          payments and expenses.
        </p>
      </div>
      <SectionTabs label="Reports sections" tabs={REPORT_TABS} active="/reports" />

      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <nav aria-label="Report periods" className="flex flex-wrap gap-2">
            {PRESETS.map(([p, label]) => (
              <Button
                key={p}
                asChild
                size="sm"
                variant={isActivePreset(p) ? 'secondary' : 'outline'}
              >
                <Link
                  href={`/reports${reportQuery({ preset: p, propertyId })}`}
                  aria-current={isActivePreset(p) ? 'true' : undefined}
                >
                  {label}
                </Link>
              </Button>
            ))}
          </nav>
          <form action="/reports" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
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
                {r.propertyOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.archived ? ' (archived)' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="groupBy" className="text-xs font-medium">
                Show by
              </label>
              <Select id="groupBy" name="groupBy" defaultValue={groupBy}>
                <option value="day">Day</option>
                <option value="month">Month</option>
              </Select>
            </div>
            <div className="flex items-end">
              <Button type="submit" variant="secondary" className="w-full">
                Show report
              </Button>
            </div>
          </form>
          <p className="text-xs text-muted-foreground">
            {periodLabel(from)} {from.slice(0, 4)} to {periodLabel(to)} {to.slice(0, 4)} · {days}{' '}
            day{days === 1 ? '' : 's'} · amounts in {r.currency}
            {to > today ? ' · includes future nights already booked' : ''}
          </p>
        </CardContent>
      </Card>

      {r.otherCurrencies.length ? (
        <Alert>
          Left out:{' '}
          {r.otherCurrencies
            .map((c) => `${c.properties} ${c.currency} propert${c.properties === 1 ? 'y' : 'ies'}`)
            .join(', ')}
          . Amounts are never converted between currencies.
        </Alert>
      ) : null}

      <section aria-labelledby="kpi-heading" className="flex flex-col gap-3">
        <h2 id="kpi-heading" className="sr-only">
          Key figures
        </h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi
            label="Earned revenue"
            value={money(t.earnedRevenue)}
            note="Nights stayed, before tax"
          />
          <Kpi
            label="Net revenue"
            value={money(t.netRevenue)}
            note="After OTA commission and fees"
          />
          <Kpi
            label="Operating profit"
            value={money(t.operatingProfit)}
            note={`Net revenue − ${money(t.expenses)} expenses`}
            negative={isNegative(t.operatingProfit)}
          />
          <Kpi
            label="Occupancy"
            value={pct(t.occupancy)}
            note={`${t.soldNights} of ${t.availableNights} available nights`}
          />
          <Kpi label="ADR" value={money(t.adr)} note="Room revenue per sold night" />
          <Kpi label="RevPAR" value={money(t.revpar)} note="Room revenue per available night" />
          <Kpi
            label="Average stay"
            value={t.averageLengthOfStay ? `${t.averageLengthOfStay} nights` : '–'}
            note={`${t.staysStarted} stay${t.staysStarted === 1 ? '' : 's'} starting in the period`}
          />
          <Kpi
            label="Cancellation rate"
            value={pct(t.cancellationRate)}
            note={`${t.cancelledBookings} of ${t.bookingsMade} bookings made`}
          />
        </dl>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Three ways to count money</CardTitle>
          <CardDescription>
            They answer different questions, so they are never added together.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 md:grid-cols-3">
            <MoneyKind
              title="Booking value"
              value={money(t.bookingValue)}
              text="Total price, tax included, of bookings made in this period that are still on (confirmed, stayed or no-show)."
            />
            <MoneyKind
              title="Earned revenue"
              value={money(t.earnedRevenue)}
              text="What guests pay for the nights stayed in this period, before tax. A stay that crosses the period is split evenly by night."
            />
            <MoneyKind
              title="Cash received"
              value={money(t.netCash)}
              text={`Payments recorded in this period (${money(t.cashReceived)}) minus refunds (${money(t.cashRefunded)}), whenever the stay is.`}
            />
          </dl>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Revenue to profit</CardTitle>
            <CardDescription>For nights stayed in the period.</CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-sm" aria-label="Revenue to profit">
              <tbody className="[&_td]:py-1.5 [&_td:last-child]:text-right [&_td:last-child]:tabular-nums">
                <Row label="Room revenue (after discounts)" value={money(t.roomRevenue)} />
                <Row label="Cleaning fees charged" value={money(t.cleaningFees)} />
                <Row label="Extra fees charged" value={money(t.extraFees)} />
                <Row label="Earned revenue" value={money(t.earnedRevenue)} strong />
                <Row label="− OTA commission" value={money(t.otaCommission)} />
                <Row label="− Payment fees" value={money(t.paymentFees)} />
                <Row label="Net revenue" value={money(t.netRevenue)} strong />
                <Row label="− Expenses" value={money(t.expenses)} />
                <Row label="Operating profit" value={money(t.operatingProfit)} strong />
              </tbody>
            </table>
            <p className="mt-3 flex gap-2 text-xs text-muted-foreground">
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              Tax collected ({money(t.taxCollected)}) is owed to the government and is not revenue.
              Cleaning fees guests pay are revenue; what you pay cleaners is an expense.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Occupancy</CardTitle>
            <CardDescription>
              Nights that could not be sold are taken out before occupancy is worked out.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-sm" aria-label="Occupancy breakdown">
              <tbody className="[&_td]:py-1.5 [&_td:last-child]:text-right [&_td:last-child]:tabular-nums">
                <Row
                  label="Unit-nights in the period"
                  value={t.unitNights.toLocaleString('en-IN')}
                />
                {UNAVAILABLE_REASONS.map((reason) => (
                  <Row
                    key={reason}
                    label={`− ${UNAVAILABLE_LABELS[reason]}`}
                    value={t.unavailable[reason].toLocaleString('en-IN')}
                    muted={t.unavailable[reason] === 0}
                  />
                ))}
                <Row
                  label="Available nights"
                  value={t.availableNights.toLocaleString('en-IN')}
                  strong
                />
                <Row label="Sold nights" value={t.soldNights.toLocaleString('en-IN')} />
                <Row label="Occupancy" value={pct(t.occupancy)} strong />
              </tbody>
            </table>
            <ExportLink href={exportHref('occupancy')} label="Occupancy CSV" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>{groupBy === 'day' ? 'Daily' : 'Monthly'} revenue</CardTitle>
            <CardDescription>
              Revenue by the night stayed; bookings and cash by the day they happened.
            </CardDescription>
          </div>
          <ExportLink href={exportHref('series')} label="CSV" />
        </CardHeader>
        <CardContent>
          <Scroll label={`${groupBy === 'day' ? 'Daily' : 'Monthly'} revenue table`}>
            <table
              className="w-full min-w-[46rem] text-sm"
              aria-label={`${groupBy === 'day' ? 'Daily' : 'Monthly'} revenue`}
            >
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground [&_th]:py-2 [&_th]:font-medium">
                  <th scope="col">{groupBy === 'day' ? 'Day' : 'Month'}</th>
                  <Num>Earned</Num>
                  <Num>Net</Num>
                  <Num>Nights sold</Num>
                  <Num>Occupancy</Num>
                  <Num>ADR</Num>
                  <Num>Booking value</Num>
                  <Num>Cash</Num>
                  <Num>Expenses</Num>
                </tr>
              </thead>
              <tbody className="[&_td]:py-1.5 [&_tr]:border-b">
                {r.series.map((p) => (
                  <tr key={p.period}>
                    <th scope="row" className="py-1.5 text-left font-normal">
                      {periodLabel(p.period)}
                    </th>
                    <Cell>{money(p.earnedRevenue)}</Cell>
                    <Cell>{money(p.netRevenue)}</Cell>
                    <Cell>{p.soldNights}</Cell>
                    <Cell>{pct(p.occupancy)}</Cell>
                    <Cell>{money(p.adr)}</Cell>
                    <Cell>{money(p.bookingValue)}</Cell>
                    <Cell>{money(p.netCash)}</Cell>
                    <Cell>{money(p.expenses)}</Cell>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-medium [&_td]:py-2">
                  <th scope="row" className="py-2 text-left">
                    Total
                  </th>
                  <Cell>{money(t.earnedRevenue)}</Cell>
                  <Cell>{money(t.netRevenue)}</Cell>
                  <Cell>{t.soldNights}</Cell>
                  <Cell>{pct(t.occupancy)}</Cell>
                  <Cell>{money(t.adr)}</Cell>
                  <Cell>{money(t.bookingValue)}</Cell>
                  <Cell>{money(t.netCash)}</Cell>
                  <Cell>{money(t.expenses)}</Cell>
                </tr>
              </tfoot>
            </table>
          </Scroll>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Booking sources</CardTitle>
              <CardDescription>
                Share of nights stayed and revenue earned in the period.
              </CardDescription>
            </div>
            <ExportLink href={exportHref('channels')} label="CSV" />
          </CardHeader>
          <CardContent>
            {r.channels.length === 0 ? (
              <p className="text-sm text-muted-foreground">No nights sold in this period.</p>
            ) : (
              <Scroll label="Booking sources table">
                <table className="w-full min-w-[28rem] text-sm" aria-label="Booking sources">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground [&_th]:py-2 [&_th]:font-medium">
                      <th scope="col">Source</th>
                      <Num>Nights</Num>
                      <Num>Share</Num>
                      <Num>Earned</Num>
                      <Num>Commission</Num>
                    </tr>
                  </thead>
                  <tbody className="[&_td]:py-1.5 [&_tr]:border-b">
                    {r.channels.map((c) => (
                      <tr key={c.channelKey}>
                        <th scope="row" className="py-1.5 text-left font-normal">
                          {c.channelName}
                        </th>
                        <Cell>{c.soldNights}</Cell>
                        <Cell>{pct(c.shareOfNights)}</Cell>
                        <Cell>{money(c.earnedRevenue)}</Cell>
                        <Cell>{money(c.otaCommission)}</Cell>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Expenses by category</CardTitle>
              <CardDescription>Dated in the period.</CardDescription>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href={`/reports/expenses${reportQuery({ from, to, propertyId })}`}>
                Expenses
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            {r.expensesByCategory.length === 0 ? (
              <p className="text-sm text-muted-foreground">No expenses recorded for this period.</p>
            ) : (
              <table className="w-full text-sm" aria-label="Expenses by category">
                <tbody className="[&_td]:py-1.5 [&_td:last-child]:text-right [&_td:last-child]:tabular-nums">
                  {r.expensesByCategory.map((e) => (
                    <Row
                      key={e.category}
                      label={categoryLabel(e.category)}
                      value={money(e.amount)}
                    />
                  ))}
                  <Row label="Total" value={money(t.expenses)} strong />
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>Properties</CardTitle>
            <CardDescription>
              Contribution of each property: net revenue minus its expenses.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <ExportLink href={exportHref('properties')} label="CSV" />
            <ExportLink href={exportHref('bookings')} label="Bookings CSV" />
          </div>
        </CardHeader>
        <CardContent>
          {r.properties.length === 0 ? (
            <p className="text-sm text-muted-foreground">No properties in {r.currency}.</p>
          ) : (
            <Scroll label="Properties table">
              <table className="w-full min-w-[46rem] text-sm" aria-label="Properties">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground [&_th]:py-2 [&_th]:font-medium">
                    <th scope="col">Property</th>
                    <Num>Earned</Num>
                    <Num>Net revenue</Num>
                    <Num>Expenses</Num>
                    <Num>Contribution</Num>
                    <Num>Occupancy</Num>
                    <Num>ADR</Num>
                    <Num>RevPAR</Num>
                  </tr>
                </thead>
                <tbody className="[&_td]:py-1.5 [&_tr]:border-b">
                  {r.properties.map((p) => (
                    <tr key={p.propertyId}>
                      <th scope="row" className="py-1.5 text-left font-normal">
                        {p.propertyName}
                      </th>
                      <Cell>{money(p.earnedRevenue)}</Cell>
                      <Cell>{money(p.netRevenue)}</Cell>
                      <Cell>{money(p.expenses)}</Cell>
                      <Cell negative={isNegative(p.operatingProfit)}>
                        {money(p.operatingProfit)}
                      </Cell>
                      <Cell>{pct(p.occupancy)}</Cell>
                      <Cell>{money(p.adr)}</Cell>
                      <Cell>{money(p.revpar)}</Cell>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-medium">
                    <th scope="row" className="py-2 text-left">
                      Operating profit
                    </th>
                    <Cell>{money(t.earnedRevenue)}</Cell>
                    <Cell>{money(t.netRevenue)}</Cell>
                    <Cell>{money(t.expenses)}</Cell>
                    <Cell negative={isNegative(t.operatingProfit)}>{money(t.operatingProfit)}</Cell>
                    <Cell>{pct(t.occupancy)}</Cell>
                    <Cell>{money(t.adr)}</Cell>
                    <Cell>{money(t.revpar)}</Cell>
                  </tr>
                </tfoot>
              </table>
            </Scroll>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        How each figure is worked out is in docs/REPORTS.md. Inquiries and pending bookings are not
        counted as sold; cancelled bookings earn nothing (any cash kept shows under cash received).
      </p>
    </div>
  );
}

function Kpi({
  label,
  value,
  note,
  negative,
}: {
  label: string;
  value: string;
  note: string;
  negative?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={`text-2xl font-semibold tabular-nums ${negative ? 'text-destructive' : ''}`}>
        {value}
      </dd>
      <dd className="text-xs text-muted-foreground">{note}</dd>
    </div>
  );
}

function MoneyKind({ title, value, text }: { title: string; value: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm font-medium">{title}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
      <dd className="text-xs text-muted-foreground">{text}</dd>
    </div>
  );
}

function Row({
  label,
  value,
  strong,
  muted,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <tr className={strong ? 'border-t font-medium' : muted ? 'text-muted-foreground' : ''}>
      <td>{label}</td>
      <td>{value}</td>
    </tr>
  );
}

function Num({ children }: { children: ReactNode }) {
  return (
    <th scope="col" className="text-right">
      {children}
    </th>
  );
}

function Cell({ children, negative }: { children: ReactNode; negative?: boolean }) {
  return (
    <td className={`text-right tabular-nums ${negative ? 'text-destructive' : ''}`}>{children}</td>
  );
}

/** Wide tables scroll sideways on small screens; focusable so keyboard users can scroll too. */
function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="-mx-1 overflow-x-auto px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </div>
  );
}

function ExportLink({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild size="sm" variant="outline">
      <a href={href} download>
        <DownloadIcon aria-hidden="true" /> {label}
      </a>
    </Button>
  );
}
