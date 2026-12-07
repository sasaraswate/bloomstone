import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  LineChartIcon,
  ListChecksIcon,
  UsersIcon,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PricingBoard } from '@/components/pricing/pricing-board';
import { ProfileSettings } from '@/components/pricing/profile-settings';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { addDays, isDate, type PriceCalendar, type PricingUnit } from '@/lib/pricing';

export const metadata: Metadata = { title: 'Pricing' };

const UUID = /^[0-9a-f-]{36}$/;
const DAYS = 90;

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const { items, today } = await apiServer<{ items: PricingUnit[]; today: string }>(
    '/pricing/units',
  );
  const canWrite = hasPermission(me, 'pricing.write');

  if (items.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Pricing</h1>
        <Alert>
          Add a property with at least one unit first: prices are set per unit.{' '}
          <Link href="/properties" className="underline">
            Go to properties
          </Link>
        </Alert>
      </div>
    );
  }

  const unitId = items.some((u) => u.id === one(sp.unitId)) ? one(sp.unitId) : items[0]!.id;
  const from = isDate(one(sp.from)) && UUID.test(unitId) ? one(sp.from) : today;
  const to = addDays(from, DAYS);
  const data = await apiServer<PriceCalendar>(
    `/pricing/calendar?unitId=${unitId}&from=${from}&to=${to}`,
  );
  const href = (f: string) => `/pricing?unitId=${unitId}&from=${f}`;
  const comp = data.dataSources.competitor;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Pricing</h1>
          <p className="text-sm text-muted-foreground">
            Nightly prices, rule-based recommendations and minimum stays for each unit.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={`/api/v1/pricing/calendar.csv?unitId=${unitId}&from=${from}&to=${to}`}>
              <DownloadIcon aria-hidden="true" /> Export CSV
            </a>
          </Button>
          <Button asChild variant="outline">
            <Link href="/pricing/rules">
              <ListChecksIcon aria-hidden="true" /> Rules
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/pricing/market">
              <LineChartIcon aria-hidden="true" /> Market comparison
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/pricing/competitors">
              <UsersIcon aria-hidden="true" /> Competitors
            </Link>
          </Button>
        </div>
      </div>

      <Alert>
        <strong>Recommendations use your own rules and data only.</strong> No live market data
        source is connected.{' '}
        {comp.listings > 0
          ? `Competitor rates come from ${comp.listings} listing${comp.listings === 1 ? '' : 's'} in ${data.unit.city} that your team entered or imported${
              comp.newestCapturedOn ? ` (newest captured ${comp.newestCapturedOn})` : ''
            }${comp.fresh ? '' : '; they are more than 7 days old, so competitor rules skip them'}.`
          : `No competitor rates for ${data.unit.city} yet.`}{' '}
        <Link href="/pricing/market" className="underline">
          Compare with the market
        </Link>
        . Prices change here only when someone applies them, and nothing is sent to Airbnb,
        Booking.com or any other site: no connected channel accepts rate updates yet.
      </Alert>

      <form
        method="get"
        action="/pricing"
        className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3"
        aria-label="Choose unit"
      >
        <label className="flex min-w-64 flex-col gap-1 text-sm">
          <span className="font-medium">Unit</span>
          <Select name="unitId" defaultValue={unitId}>
            {items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.name} · {u.propertyName}
              </option>
            ))}
          </Select>
        </label>
        <input type="hidden" name="from" value={from} />
        <Button type="submit" variant="secondary">
          Show
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button asChild variant="outline" size="icon" aria-label="Previous 90 days">
            <Link href={href(addDays(from, -DAYS))}>
              <ChevronLeftIcon aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={href(today)}>Today</Link>
          </Button>
          <Button asChild variant="outline" size="icon" aria-label="Next 90 days">
            <Link href={href(to)}>
              <ChevronRightIcon aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </form>

      <ProfileSettings key={`${unitId}-profile`} unit={data.unit} canWrite={canWrite} />

      <PricingBoard key={`${unitId}|${from}`} data={data} canWrite={canWrite} />
    </div>
  );
}
