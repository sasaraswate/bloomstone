import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TaskBoard } from '@/components/housekeeping/task-board';
import { SectionTabs } from '@/components/reports/section-tabs';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { HOUSEKEEPING_TABS, type TaskList } from '@/lib/housekeeping';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { addDays, reportQuery } from '@/lib/reports';

export const metadata: Metadata = { title: 'Housekeeping' };

const RANGES = [
  ['today', 'Today', 0],
  ['week', 'Next 7 days', 6],
  ['month', 'Next 30 days', 29],
] as const;

export default async function HousekeepingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const range = RANGES.find(([r]) => r === one(sp.range)) ?? RANGES[1];
  const assignee = ['me', 'none'].includes(one(sp.assignee)) ? one(sp.assignee) : '';
  const status = one(sp.status) === 'all' ? 'all' : 'open';
  const propertyId = /^[0-9a-f-]{36}$/.test(one(sp.propertyId)) ? one(sp.propertyId) : '';

  const { today } = await apiServer<{ today: string }>('/bookings/summary');
  const [list, unitsRes, propertiesRes] = await Promise.all([
    apiServer<TaskList>(
      `/housekeeping/tasks${reportQuery({
        from: today,
        to: addDays(today, range[2]),
        status,
        assignee,
        propertyId,
      })}`,
    ),
    apiServer<{ items: { id: string; code: string; name: string; propertyName: string }[] }>(
      '/units?status=current&pageSize=100',
    ),
    apiServer<{ items: { id: string; name: string }[] }>('/properties?status=active&pageSize=100'),
  ]);
  const keep = {
    range: range[0] === 'week' ? '' : range[0],
    assignee,
    status: status === 'all' ? 'all' : '',
    propertyId,
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Housekeeping</h1>
        <p className="text-sm text-muted-foreground">
          Checkout cleans are added automatically for every confirmed booking. Add other tasks and
          maintenance requests by hand.
        </p>
      </div>
      <SectionTabs label="Housekeeping sections" tabs={HOUSEKEEPING_TABS} active="/housekeeping" />

      <div className="flex flex-col gap-3">
        <nav aria-label="Task period" className="flex flex-wrap gap-2">
          {RANGES.map(([r, label]) => (
            <Button key={r} asChild size="sm" variant={r === range[0] ? 'secondary' : 'outline'}>
              <Link
                href={`/housekeeping${reportQuery({ ...keep, range: r === 'week' ? '' : r })}`}
                aria-current={r === range[0] ? 'true' : undefined}
              >
                {label}
              </Link>
            </Button>
          ))}
        </nav>
        <form
          action="/housekeeping"
          className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
          aria-label="Filter tasks"
        >
          {keep.range ? <input type="hidden" name="range" value={keep.range} /> : null}
          <label htmlFor="assignee" className="sr-only">
            Who
          </label>
          <Select id="assignee" name="assignee" defaultValue={assignee}>
            <option value="">Everyone</option>
            <option value="me">My tasks</option>
            <option value="none">Not assigned</option>
          </Select>
          <label htmlFor="status" className="sr-only">
            Status
          </label>
          <Select id="status" name="status" defaultValue={status}>
            <option value="open">To do or to inspect</option>
            <option value="all">All, including inspected</option>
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
      </div>

      <TaskBoard
        list={list}
        today={today}
        meId={me.user.id}
        canWrite={hasPermission(me, 'operations.write')}
        canInspect={hasPermission(me, 'properties.write')}
        units={unitsRes.items}
      />
    </div>
  );
}
