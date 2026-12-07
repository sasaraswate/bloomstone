import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminHeader } from '@/components/admin/admin-header';
import { SubscriptionEditor } from '@/components/admin/subscription-editor';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { STATUS_LABELS, STATUS_VARIANTS, type AdminTenantDetail } from '@/lib/billing';
import { ROLE_LABELS, type Role } from '@/lib/me';
import { apiServerOptional, getMe } from '@/lib/me.server';
import { formatMoney } from '@/lib/properties';

export const metadata: Metadata = { title: 'Super-admin: workspace' };

const fmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '–';

export default async function AdminTenantPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me?.isPlatformAdmin) notFound();
  const { id } = await params;
  const t = await apiServerOptional<AdminTenantDetail>(`/platform/tenants/${id}`);
  if (!t) notFound();
  const eff = t.standing.effectiveStatus;

  return (
    <>
      <AdminHeader
        title={t.name}
        active="/admin"
        text={`Workspace ${t.slug}, created ${fmt(t.createdAt)}.`}
      />
      <Link href="/admin" className="text-sm underline">
        ← All workspaces
      </Link>
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Subscription</CardTitle>
              {eff ? <Badge variant={STATUS_VARIANTS[eff]}>{STATUS_LABELS[eff]}</Badge> : null}
              {t.standing.access === 'read_only' ? (
                <Badge variant="destructive">Read-only</Badge>
              ) : null}
              {t.isDemo ? <Badge variant="warning">Demo</Badge> : null}
            </div>
            <CardDescription>
              Manual changes are for payments made outside the app (bank transfer, UPI) and pilots.
              Each change is written to the workspace’s audit log with your name.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SubscriptionEditor
              tenantId={t.id}
              subscription={t.subscription}
              notes={t.notes}
              plans={t.plans}
              usage={t.usage}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Members and usage</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <p>
              {t.usage.properties} properties · {t.usage.units} units · {t.usage.users} users
            </p>
            <ul className="flex flex-col gap-1">
              {t.members.map((m) => (
                <li key={m.email}>
                  {m.name} <span className="text-muted-foreground">{m.email}</span>{' '}
                  <Badge variant="outline">{ROLE_LABELS[m.role as Role] ?? m.role}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Billing history</CardTitle>
          </CardHeader>
          <CardContent>
            {t.invoices.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments recorded.</p>
            ) : (
              <ul className="flex flex-col divide-y text-sm">
                {t.invoices.map((i) => (
                  <li key={i.id} className="flex justify-between gap-2 py-2">
                    <span className="font-mono text-xs">{i.number}</span>
                    <span>{i.status}</span>
                    <span className="tabular-nums">{formatMoney(i.total, i.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Payment events</CardTitle>
            <CardDescription>
              Webhooks received from the payment provider for this workspace.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {t.paymentEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="flex flex-col divide-y text-sm">
                {t.paymentEvents.map((e) => (
                  <li key={e.id} className="flex justify-between gap-2 py-2">
                    <span>{e.eventType}</span>
                    <span className="text-muted-foreground">{e.outcome}</span>
                    <span className="tabular-nums">{fmt(e.receivedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Subscription changes</CardTitle>
          <CardDescription>From the workspace’s audit log.</CardDescription>
        </CardHeader>
        <CardContent>
          {t.audit.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          ) : (
            <ul className="flex flex-col divide-y text-sm">
              {t.audit.map((a, n) => (
                <li key={n} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium">{a.action}</span>
                  <span className="text-muted-foreground">
                    {a.actorUserId ? 'by a person' : 'automatic'}
                  </span>
                  <span className="tabular-nums">{fmt(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
