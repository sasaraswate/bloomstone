import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminHeader } from '@/components/admin/admin-header';
import { METRIC_COLUMNS, type BetaMetrics } from '@/lib/feedback';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Super-admin: beta metrics' };

const fmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        timeZone: 'Asia/Kolkata',
      })
    : '–';

export default async function AdminMetricsPage() {
  const me = await getMe();
  if (!me?.isPlatformAdmin) notFound();
  const data = await apiServer<BetaMetrics>('/platform/metrics?days=30');
  const active = data.workspaces.filter((w) => w.activeDays > 0);
  const weekly = data.workspaces.filter((w) => w.activeDays >= 4);
  return (
    <>
      <AdminHeader
        title="Beta metrics"
        active="/admin/metrics"
        text={`Last ${data.days} days, from product events (counts only, no personal data). Targets and go/no-go criteria: docs/launch/BETA_METRICS.md.`}
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-card p-3">
          <dt className="text-xs text-muted-foreground">Workspaces</dt>
          <dd className="text-xl font-semibold tabular-nums">{data.workspaces.length}</dd>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <dt className="text-xs text-muted-foreground">Active in the period</dt>
          <dd className="text-xl font-semibold tabular-nums">{active.length}</dd>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <dt className="text-xs text-muted-foreground">Active on 4+ days</dt>
          <dd className="text-xl font-semibold tabular-nums">{weekly.length}</dd>
        </div>
      </dl>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">Activity per workspace</caption>
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="p-3 font-medium">Workspace</th>
              <th className="p-3 font-medium">Active days</th>
              <th className="p-3 font-medium">Last active</th>
              {METRIC_COLUMNS.map(([, label]) => (
                <th key={label} className="p-3 text-right font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.workspaces.map((w) => (
              <tr key={w.tenantId}>
                <td className="p-3">
                  <Link
                    href={`/admin/tenants/${w.tenantId}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {w.workspace}
                  </Link>
                </td>
                <td className="p-3 tabular-nums">{w.activeDays}</td>
                <td className="p-3">{fmt(w.lastActive)}</td>
                {METRIC_COLUMNS.map(([key]) => (
                  <td key={key} className="p-3 text-right tabular-nums">
                    {w.events[key] ?? 0}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
