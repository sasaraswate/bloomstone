import { ArrowLeftIcon, LineChartIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CompetitorImport } from '@/components/market/competitor-import';
import { CompetitorsManager } from '@/components/market/competitors-manager';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { CompetitorList } from '@/lib/market';
import { hasPermission, hasFeature } from '@/lib/me';
import { UpgradeNotice } from '@/components/billing/upgrade-notice';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Competitors' };

export default async function CompetitorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasFeature(me, 'market_intelligence')) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Competitors and rates</h1>
        <UpgradeNotice me={me} feature="market_intelligence" />
      </div>
    );
  }
  const sp = await searchParams;
  const status = ['active', 'inactive', 'all'].includes(String(sp.status))
    ? String(sp.status)
    : 'all';
  const [list, providers] = await Promise.all([
    apiServer<CompetitorList>(`/market/competitors?status=${status}`),
    apiServer<{ providers: { id: string; name: string }[]; liveMarketData: boolean }>(
      '/market/providers',
    ),
  ]);
  const canWrite = hasPermission(me, 'pricing.write');

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <Link
          href="/pricing"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Pricing
        </Link>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Competitors and rates</h1>
            <p className="text-sm text-muted-foreground">
              Listings you compare against, and the nightly rates you collected for them yourself
              from sources you are allowed to use.
            </p>
          </div>
          <Button asChild variant="outline">
            <Link href="/pricing/market">
              <LineChartIcon aria-hidden="true" /> Market comparison
            </Link>
          </Button>
        </div>
      </div>

      <CompetitorsManager list={list} status={status} canWrite={canWrite} />
      {canWrite ? <CompetitorImport staleAfterDays={list.staleAfterDays} /> : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Market data providers</CardTitle>
          <CardDescription>
            Paid market-data services (for example AirDNA) can only be connected with a licence and
            documented API access.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {providers.providers.length === 0 ? (
            <p>
              <strong>None connected.</strong> Bloomstone has no live market data: it does not read
              Airbnb, Booking.com or other websites, and it does not estimate occupancy, average
              daily rate (ADR) or RevPAR. Everything on these pages comes from rates entered or
              imported by your team. See docs/MARKET.md for how a licensed provider would be added.
            </p>
          ) : (
            <ul className="list-disc pl-5">
              {providers.providers.map((p) => (
                <li key={p.id}>{p.name}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
