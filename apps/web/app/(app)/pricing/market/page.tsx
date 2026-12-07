import { ArrowLeftIcon, UsersIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ComparisonView } from '@/components/market/comparison-view';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { ageLabel, capturedLabel, type Comparison, type CompetitorList } from '@/lib/market';
import { hasFeature } from '@/lib/me';
import { UpgradeNotice } from '@/components/billing/upgrade-notice';
import { getMe, apiServer } from '@/lib/me.server';
import { addDays, type PricingUnit } from '@/lib/pricing';
import type { PropertyList } from '@/lib/properties';

export const metadata: Metadata = { title: 'Market comparison' };

const RANGES = [30, 60, 90] as const;
const UUID = /^[0-9a-f-]{36}$/;

export default async function MarketPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasFeature(me, 'market_intelligence')) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Market comparison</h1>
        <UpgradeNotice me={me} feature="market_intelligence" />
      </div>
    );
  }
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const [props, unitsRes, comps] = await Promise.all([
    apiServer<PropertyList>('/properties?status=active&pageSize=100'),
    apiServer<{ items: PricingUnit[]; today: string }>('/pricing/units'),
    apiServer<CompetitorList>('/market/competitors?status=active'),
  ]);

  const header = (
    <div>
      <Link
        href="/pricing"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeftIcon className="size-4" aria-hidden="true" /> Pricing
      </Link>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Market comparison</h1>
          <p className="text-sm text-muted-foreground">
            Your nightly prices next to the competitor rates you entered or imported.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/pricing/competitors">
            <UsersIcon aria-hidden="true" /> Competitors and rates
          </Link>
        </Button>
      </div>
    </div>
  );

  if (props.items.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <Alert>
          Add a property first.{' '}
          <Link href="/properties" className="underline">
            Go to properties
          </Link>
        </Alert>
      </div>
    );
  }

  // Default to the first property whose city has competitor listings.
  const compCities = new Set(comps.items.map((c) => c.city?.toLowerCase()));
  const propertyId = props.items.some((p) => p.id === one(sp.propertyId))
    ? one(sp.propertyId)
    : (props.items.find((p) => compCities.has(p.city.toLowerCase())) ?? props.items[0]!).id;
  const propertyUnits = unitsRes.items.filter((u) => u.propertyId === propertyId);
  const unitParam = one(sp.unitId);
  const unitId =
    unitParam === 'none'
      ? ''
      : propertyUnits.some((u) => u.id === unitParam)
        ? unitParam
        : (propertyUnits[0]?.id ?? '');
  const days = (RANGES as readonly number[]).includes(Number(one(sp.days)))
    ? Number(one(sp.days))
    : 30;
  const bedrooms = /^\d{1,2}$/.test(one(sp.bedrooms)) ? one(sp.bedrooms) : '';
  const from = unitsRes.today;
  const to = addDays(from, days);
  const qs = new URLSearchParams({ propertyId, from, to });
  if (unitId && UUID.test(unitId)) qs.set('unitId', unitId);
  if (bedrooms) qs.set('bedrooms', bedrooms);
  const data = await apiServer<Comparison>(`/market/comparison?${qs}`);
  const s = data.summary;

  return (
    <div className="flex flex-col gap-4">
      {header}

      <Alert>
        <strong>No live market data is connected.</strong> Every figure below comes from competitor
        rates someone in your workspace typed in or imported, for listings in {data.property.city}.
        Bloomstone does not read Airbnb, Booking.com or other websites, and does not estimate
        occupancy or average daily rates.
      </Alert>

      {s.competitors === 0 ? null : (
        <Alert variant={s.stale ? 'error' : 'info'}>
          Last rate captured {capturedLabel(s.lastCapturedAt)} ({ageLabel(s.lastCapturedAgeDays)}
          ).{' '}
          {s.stale
            ? `Everything here is more than ${data.staleAfterDays} days old: rates may have changed, and competitor pricing rules ignore them.`
            : `Rates older than ${data.staleAfterDays} days are marked stale.`}
          {s.otherCurrencyExcluded
            ? ` ${s.otherCurrencyExcluded} rate${s.otherCurrencyExcluded === 1 ? ' is' : 's are'} in another currency and left out (no conversion).`
            : ''}
        </Alert>
      )}

      <form
        method="get"
        action="/pricing/market"
        className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
        aria-label="Comparison filters"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Property</span>
          <Select name="propertyId" defaultValue={propertyId}>
            {props.items.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.city})
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Your unit</span>
          <Select name="unitId" defaultValue={unitId || 'none'}>
            <option value="none">Don&apos;t show my price</option>
            {propertyUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Competitor bedrooms</span>
          <Select name="bedrooms" defaultValue={bedrooms}>
            <option value="">Any</option>
            {[0, 1, 2, 3, 4, 5].map((b) => (
              <option key={b} value={b}>
                {b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Next</span>
          <Select name="days" defaultValue={String(days)}>
            {RANGES.map((r) => (
              <option key={r} value={r}>
                {r} nights
              </option>
            ))}
          </Select>
        </label>
        <div className="flex items-end">
          <Button type="submit" variant="secondary">
            Show
          </Button>
        </div>
      </form>

      {s.competitors === 0 ? (
        <Alert>
          No active competitor listings in {data.property.city}
          {bedrooms ? ` with ${bedrooms} bedroom${bedrooms === '1' ? '' : 's'}` : ''} yet.{' '}
          <Link href="/pricing/competitors" className="underline">
            Add competitors or import rates
          </Link>
        </Alert>
      ) : (
        <ComparisonView data={data} />
      )}
    </div>
  );
}
