import { BuildingIcon, DownloadIcon, PlusIcon, SearchIcon, UploadIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LoadSampleButton } from '@/components/properties/load-sample-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { listQuery, type PropertyList } from '@/lib/properties';

export const metadata: Metadata = { title: 'Properties' };

const PAGE_SIZE = 20;
const STATUSES = [
  ['active', 'Active'],
  ['archived', 'Archived'],
  ['all', 'All'],
] as const;

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const q = one(sp.q).slice(0, 100);
  const status = STATUSES.some(([s]) => s === one(sp.status)) ? one(sp.status) : 'active';
  const city = one(sp.city).slice(0, 100);
  const page = Math.max(1, Math.min(10_000, Number.parseInt(one(sp.page), 10) || 1));

  const params = new URLSearchParams({ status, page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) params.set('q', q);
  if (city) params.set('city', city);
  const list = await apiServer<PropertyList>(`/properties?${params}`);
  const canWrite = hasPermission(me, 'properties.write');
  const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
  const filtered = Boolean(q || city || status !== 'active');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Properties</h1>
          <p className="text-sm text-muted-foreground">
            Properties, rentable units, amenities and rates.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/properties/import">
              {canWrite ? <UploadIcon aria-hidden="true" /> : <DownloadIcon aria-hidden="true" />}
              {canWrite ? 'Import / export' : 'Export'}
            </Link>
          </Button>
          {canWrite ? (
            <Button asChild size="sm">
              <Link href="/properties/new">
                <PlusIcon aria-hidden="true" /> Add property
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {list.total === 0 && !filtered ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BuildingIcon className="size-4 text-primary" aria-hidden="true" />
              Set up your inventory
            </CardTitle>
            <CardDescription>
              {canWrite
                ? 'Add your first property with the guided setup, import a CSV, or load the sample pilot inventory to explore.'
                : 'No properties yet. An owner, admin or manager can add them.'}
            </CardDescription>
          </CardHeader>
          {canWrite ? (
            <CardContent className="flex flex-wrap items-start gap-2">
              <Button asChild size="sm">
                <Link href="/properties/new">Start guided setup</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/properties/import">Import CSV</Link>
              </Button>
              <LoadSampleButton />
            </CardContent>
          ) : null}
        </Card>
      ) : (
        <>
          <form
            role="search"
            className="grid gap-2 sm:grid-cols-[1fr_12rem_10rem_auto]"
            action="/properties"
          >
            <label htmlFor="q" className="sr-only">
              Search
            </label>
            <div className="relative">
              <SearchIcon
                className="absolute left-3 top-3 size-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="q"
                name="q"
                defaultValue={q}
                placeholder="Search name, code or city"
                className="pl-9"
                maxLength={100}
              />
            </div>
            <label htmlFor="city" className="sr-only">
              City
            </label>
            <Select id="city" name="city" defaultValue={city}>
              <option value="">All cities</option>
              {list.cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <label htmlFor="status" className="sr-only">
              Status
            </label>
            <Select id="status" name="status" defaultValue={status}>
              {STATUSES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>

          {list.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No properties match.{' '}
              <Link href="/properties" className="underline">
                Clear filters
              </Link>
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {list.items.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/properties/${p.id}`}
                    className="flex h-full flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs hover:bg-accent"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{p.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                      {p.isDemo ? <Badge variant="warning">Demo</Badge> : null}
                      {p.status === 'archived' ? <Badge variant="outline">Archived</Badge> : null}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {[p.city, p.state].filter(Boolean).join(', ')} · {p.currency} · {p.timeZone}
                    </p>
                    <p className="text-sm">
                      <span className="font-medium tabular-nums">{p.unitCount}</span> unit
                      {p.unitCount === 1 ? '' : 's'}
                      {p.photoCount
                        ? ` · ${p.photoCount} photo${p.photoCount === 1 ? '' : 's'}`
                        : ''}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              {list.total} propert{list.total === 1 ? 'y' : 'ies'} · page {page} of {pages}
            </span>
            <div className="flex gap-2">
              {page > 1 ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/properties${listQuery({ q, status, city, page: page - 1 })}`}>
                    Previous
                  </Link>
                </Button>
              ) : null}
              {page < pages ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/properties${listQuery({ q, status, city, page: page + 1 })}`}>
                    Next
                  </Link>
                </Button>
              ) : null}
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
