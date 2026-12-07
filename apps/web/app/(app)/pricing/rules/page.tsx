import { ArrowLeftIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CompetitorRates, type CompetitorSummary } from '@/components/pricing/competitor-rates';
import { RulesManager } from '@/components/pricing/rules-manager';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import type { PricingRule, PricingUnit } from '@/lib/pricing';
import type { PropertyList } from '@/lib/properties';

export const metadata: Metadata = { title: 'Pricing rules' };

export default async function PricingRulesPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const [rules, units, properties, competitors] = await Promise.all([
    apiServer<{ items: PricingRule[] }>('/pricing/rules'),
    apiServer<{ items: PricingUnit[] }>('/pricing/units'),
    apiServer<PropertyList>('/properties?status=active&pageSize=100'),
    apiServer<CompetitorSummary>('/pricing/competitor-rates/summary'),
  ]);
  const canWrite = hasPermission(me, 'pricing.write');

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <Link
          href="/pricing"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Pricing
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Pricing rules</h1>
        <p className="text-sm text-muted-foreground">
          Rules adjust the base price night by night. In each category (day of week, season, dates,
          event, occupancy, lead time, competitor) only the highest-priority matching rule applies;
          the winners add together, then the result is rounded and kept within the unit&apos;s
          minimum and maximum. See the formula in docs/PRICING.md.
        </p>
      </div>
      <RulesManager
        rules={rules.items}
        properties={properties.items.map((p) => ({ id: p.id, name: p.name }))}
        units={units.items}
        canWrite={canWrite}
      />
      <CompetitorRates data={competitors} canWrite={canWrite} />
    </div>
  );
}
