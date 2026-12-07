import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminHeader } from '@/components/admin/admin-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { STATUS_LABELS, STATUS_VARIANTS, type AdminTenantList } from '@/lib/billing';
import { getMe, apiServer } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Super-admin: workspaces' };

const FILTERS = [
  ['all', 'All'],
  ['trialing', 'Free trial'],
  ['active', 'Active'],
  ['past_due', 'Payment overdue'],
  ['read_only', 'Read-only'],
  ['cancelled', 'Cancelled'],
  ['expired', 'Expired'],
] as const;

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '–';

export default async function AdminTenantsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.isPlatformAdmin) notFound();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const status = FILTERS.some(([k]) => k === one(sp.status)) ? one(sp.status) : 'all';
  const q = one(sp.q).slice(0, 100);
  const qs = new URLSearchParams({ status, ...(q ? { q } : {}) });
  const data = await apiServer<AdminTenantList>(`/platform/tenants?${qs}`);

  return (
    <>
      <AdminHeader
        title="Workspaces"
        active="/admin"
        text="Every customer workspace, its plan and subscription status."
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {FILTERS.map(([k, label]) => (
          <div key={k} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{data.counts[k] ?? 0}</dd>
          </div>
        ))}
      </dl>
      <Card>
        <CardContent className="pt-6">
          <form
            action="/admin"
            className="flex flex-wrap items-end gap-2"
            aria-label="Filter workspaces"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor="q" className="text-xs font-medium">
                Search
              </label>
              <Input id="q" name="q" defaultValue={q} placeholder="Name or slug" className="w-56" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="status" className="text-xs font-medium">
                Status
              </label>
              <Select id="status" name="status" defaultValue={status} className="w-44">
                {FILTERS.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>
        </CardContent>
      </Card>
      {data.items.length === 0 ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          No workspaces match.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Workspace</th>
                <th className="p-3 font-medium">Plan</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Ends / renews</th>
                <th className="p-3 font-medium">Properties</th>
                <th className="p-3 font-medium">Users</th>
                <th className="p-3 font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.items.map((t) => {
                const eff = t.standing.effectiveStatus;
                return (
                  <tr key={t.id}>
                    <td className="p-3">
                      <Link
                        href={`/admin/tenants/${t.id}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {t.name}
                      </Link>
                      {t.isDemo ? (
                        <Badge variant="warning" className="ml-2">
                          Demo
                        </Badge>
                      ) : null}
                      <div className="text-xs text-muted-foreground">
                        {t.owners.join(', ') || '–'}
                      </div>
                    </td>
                    <td className="p-3">
                      {t.subscription ? (
                        <>
                          {t.subscription.planName}
                          <div className="text-xs text-muted-foreground">
                            {t.subscription.billingInterval}
                          </div>
                        </>
                      ) : (
                        'None'
                      )}
                    </td>
                    <td className="p-3">
                      {eff ? (
                        <Badge variant={STATUS_VARIANTS[eff]}>{STATUS_LABELS[eff]}</Badge>
                      ) : (
                        '–'
                      )}
                      {t.standing.access === 'read_only' ? (
                        <div className="text-xs text-destructive">Read-only</div>
                      ) : null}
                    </td>
                    <td className="p-3 tabular-nums">{fmtDate(t.standing.until)}</td>
                    <td className="p-3 tabular-nums">
                      {t.usage.properties}
                      <div className="text-xs text-muted-foreground">{t.usage.units} units</div>
                    </td>
                    <td className="p-3 tabular-nums">{t.usage.users}</td>
                    <td className="p-3 tabular-nums">{fmtDate(t.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
