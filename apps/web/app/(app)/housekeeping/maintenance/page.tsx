import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MaintenanceManager } from '@/components/housekeeping/maintenance-manager';
import { SectionTabs } from '@/components/reports/section-tabs';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { HOUSEKEEPING_TABS, type MaintenanceList } from '@/lib/housekeeping';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { reportQuery } from '@/lib/reports';

export const metadata: Metadata = { title: 'Maintenance' };

export default async function MaintenancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const status = one(sp.status) === 'all' ? 'all' : 'open';
  const propertyId = /^[0-9a-f-]{36}$/.test(one(sp.propertyId)) ? one(sp.propertyId) : '';
  const { today } = await apiServer<{ today: string }>('/bookings/summary');
  const [list, unitsRes, propertiesRes] = await Promise.all([
    apiServer<MaintenanceList>(`/maintenance${reportQuery({ status, propertyId })}`),
    apiServer<{ items: { id: string; code: string; name: string; propertyId: string }[] }>(
      '/units?status=current&pageSize=100',
    ),
    apiServer<{ items: { id: string; name: string }[] }>('/properties?status=active&pageSize=100'),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Housekeeping</h1>
        <p className="text-sm text-muted-foreground">
          Repairs and other maintenance requests, most urgent first.
        </p>
      </div>
      <SectionTabs
        label="Housekeeping sections"
        tabs={HOUSEKEEPING_TABS}
        active="/housekeeping/maintenance"
      />
      <form
        action="/housekeeping/maintenance"
        className="grid gap-2 sm:grid-cols-3"
        aria-label="Filter maintenance requests"
      >
        <label htmlFor="status" className="sr-only">
          Status
        </label>
        <Select id="status" name="status" defaultValue={status}>
          <option value="open">Open and in progress</option>
          <option value="all">All, including resolved</option>
        </Select>
        <label htmlFor="propertyId" className="sr-only">
          Property
        </label>
        <Select id="propertyId" name="propertyId" defaultValue={propertyId}>
          <option value="">All properties</option>
          {propertiesRes.items.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
      </form>
      <MaintenanceManager
        list={list}
        today={today}
        canWrite={hasPermission(me, 'operations.write')}
        properties={propertiesRes.items}
        units={unitsRes.items}
      />
    </div>
  );
}
