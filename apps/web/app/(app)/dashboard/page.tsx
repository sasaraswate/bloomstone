import type { Metadata } from 'next';
import Link from 'next/link';
import { NavIcon } from '@/components/app-shell/nav-icon';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { webEnv } from '@/lib/env.server';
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

export default async function DashboardPage() {
  const status = await getSystemStatus(webEnv().API_INTERNAL_URL);
  const modules = NAV_ITEMS.filter((i) => i.href !== '/dashboard');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Foundation build. Business modules are not built yet; property and booking figures appear
          here from playbook Prompt 5 onwards.
        </p>
      </div>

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
                    <Badge variant="outline">Prompt {m.prompt}</Badge>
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
