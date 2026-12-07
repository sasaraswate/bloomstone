import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { NavIcon } from '@/components/app-shell/nav-icon';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { webEnv } from '@/lib/env.server';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import type { BookingSummary } from '@/lib/bookings';
import { UNIT_TYPE_LABELS, type InventorySummary } from '@/lib/properties';
import { NAV_ITEMS } from '@/lib/nav';
import { getSystemStatus, type ServiceState } from '@/lib/system-status';

export const metadata: Metadata = { title: 'Dashboard' };
// Status must be live, never prerendered at build time.
export const dynamic = 'force-dynamic';

const STATE_LABEL: Record<
  ServiceState,
  { text: string; variant: 'success' | 'warning' | 'destructive' }
> = {
  ok: { text: 'Connected', variant: 'success' },
  not_configured: { text: 'Not configured', variant: 'warning' },
  error: { text: 'Error', variant: 'destructive' },
  unreachable: { text: 'Unreachable', variant: 'destructive' },
};

function StatusRow({ label, state }: { label: string; state: ServiceState }) {
  const s = STATE_LABEL[state];
  return (
    <div className="flex items-center justify-between py-2">
      <dt className="text-sm">{label}</dt>
      <dd>
        <Badge variant={s.variant}>{s.text}</Badge>
      </dd>
    </div>
  );
}

/** Sections that are working (the rest are placeholders until their milestone). */
const BUILT = new Set([
  '/properties',
  '/bookings',
  '/calendar',
  '/housekeeping',
  '/channels',
  '/pricing',
  '/reports',
  '/settings',
]);

function Stat({
  label,
  value,
  note,
  href,
}: {
  label: string;
  value: number;
  note: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-3xl font-semibold tabular-nums">{value.toLocaleString('en-IN')}</p>
      <p className="truncate text-xs text-muted-foreground" title={note}>
        {note}
      </p>
    </>
  );
  const cls = 'flex flex-col gap-1 rounded-lg border bg-card p-5 shadow-xs';
  return href ? (
    <Link href={href} className={`${cls} hover:bg-accent`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export default async function DashboardPage() {
  // Rendered in parallel with the layout's redirect: check before tenant-scoped calls.
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const [status, inventory, today] = await Promise.all([
    getSystemStatus(webEnv().API_INTERNAL_URL),
    hasPermission(me, 'properties.read')
      ? apiServer<InventorySummary>('/properties/summary')
      : Promise.resolve(null),
    hasPermission(me, 'bookings.read')
      ? apiServer<BookingSummary>('/bookings/summary')
      : Promise.resolve(null),
  ]);
  const modules = NAV_ITEMS.filter((i) => i.href !== '/dashboard');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Today&apos;s stays and your inventory at a glance.
        </p>
      </div>

      {today ? (
        <section aria-label="Today" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Arrivals today"
            value={today.arrivals}
            note="Confirmed check-ins"
            href="/bookings"
          />
          <Stat
            label="Departures today"
            value={today.departures}
            note="Check-outs"
            href="/bookings"
          />
          <Stat
            label="In house"
            value={today.inHouse}
            note="Checked in now"
            href="/bookings?status=checked_in"
          />
          <Stat
            label="Next 30 days"
            value={today.upcoming30Days}
            note={
              today.awaitingConfirmation
                ? `${today.awaitingConfirmation} awaiting confirmation`
                : 'Confirmed arrivals'
            }
            href="/bookings"
          />
        </section>
      ) : null}

      {inventory ? (
        <section aria-label="Inventory" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Properties"
            value={inventory.properties.active}
            note={
              inventory.properties.archived ? `${inventory.properties.archived} archived` : 'Active'
            }
            href="/properties"
          />
          <Stat
            label="Units"
            value={inventory.units.active}
            note={
              inventory.units.byType.length
                ? inventory.units.byType
                    .map((t) => `${t.count} × ${UNIT_TYPE_LABELS[t.unitType]}`)
                    .join(', ')
                : 'Active, bookable'
            }
            href="/properties"
          />
          <Stat label="Bedrooms" value={inventory.units.bedrooms} note="Across active units" />
          <Stat
            label="Guest capacity"
            value={inventory.units.maxGuests}
            note={
              inventory.units.inactive
                ? `${inventory.units.inactive} unit(s) inactive`
                : 'Max guests per night'
            }
          />
        </section>
      ) : null}
      {inventory && inventory.properties.active === 0 && hasPermission(me, 'properties.write') ? (
        <Card>
          <CardHeader>
            <CardTitle>Add your first property</CardTitle>
            <CardDescription>
              Use the guided setup, import a CSV, or load the sample pilot inventory.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              href="/properties/new"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Start guided setup →
            </Link>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-1">
          <CardHeader>
            <CardTitle>System status</CardTitle>
            <CardDescription>
              Checked {new Date(status.checkedAt).toLocaleTimeString('en-IN')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <StatusRow label="API" state={status.api} />
              <StatusRow label="Database" state={status.database} />
            </dl>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Build roadmap</CardTitle>
            <CardDescription>Each section is built in its own playbook milestone.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2 sm:grid-cols-2">
              {modules.map((m) => (
                <li key={m.href}>
                  <Link
                    href={m.href}
                    className="flex items-center gap-3 rounded-md border p-3 text-sm hover:bg-accent"
                  >
                    <NavIcon name={m.icon} className="size-4 text-primary" />
                    <span className="flex-1 font-medium">{m.label}</span>
                    {BUILT.has(m.href) ? (
                      <Badge variant="success">Available</Badge>
                    ) : (
                      <Badge variant="outline">Prompt {m.prompt}</Badge>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
