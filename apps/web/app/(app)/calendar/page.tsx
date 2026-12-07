import { ChevronLeftIcon, ChevronRightIcon, RefreshCwIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarBoard } from '@/components/calendar/calendar-board';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { BOOKING_STATUSES, shortDate, STATUS_LABELS, type Channel } from '@/lib/bookings';
import {
  CALENDAR_VIEWS,
  calendarQuery,
  isDate,
  rangeFor,
  rangeLabel,
  type CalendarData,
  type CalendarView,
} from '@/lib/calendar';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import type { PropertyList } from '@/lib/properties';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Calendar' };

const UUID = /^[0-9a-f-]{36}$/;
const VIEW_LABELS: Record<CalendarView, string> = { month: 'Month', week: 'Week', day: 'Day' };

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const view = (CALENDAR_VIEWS as string[]).includes(one(sp.view))
    ? (one(sp.view) as CalendarView)
    : 'month';
  const propertyId = UUID.test(one(sp.propertyId)) ? one(sp.propertyId) : '';
  const unitId = UUID.test(one(sp.unitId)) ? one(sp.unitId) : '';
  const channel = /^[a-z0-9_]{1,40}$/.test(one(sp.channel)) ? one(sp.channel) : '';
  const status = (BOOKING_STATUSES as readonly string[]).includes(one(sp.status))
    ? one(sp.status)
    : '';

  const [summary, channelsRes, propertiesRes, unitsRes] = await Promise.all([
    apiServer<{ today: string }>('/bookings/summary'),
    apiServer<{ channels: Channel[] }>('/bookings/channels'),
    apiServer<PropertyList>('/properties?status=all&pageSize=100'),
    apiServer<{ items: { id: string; code: string; propertyId: string; propertyName: string }[] }>(
      '/units?pageSize=100',
    ),
  ]);
  const date = isDate(one(sp.date)) ? one(sp.date) : summary.today;
  const range = rangeFor(view, date);
  const data = await apiServer<CalendarData>(
    `/calendar${calendarQuery({ from: range.from, to: range.to, propertyId, unitId, channel, status })}`,
  );

  const canBook = hasPermission(me, 'bookings.write');
  const canBlock = hasPermission(me, 'calendar.write');
  const filters = { propertyId, unitId, channel, status };
  const href = (p: Partial<Record<string, string>>) =>
    `/calendar${calendarQuery({ view, date, ...filters, ...p })}`;
  const unitOptions = unitsRes.items.filter((u) => !propertyId || u.propertyId === propertyId);
  const unitCode = new Map(data.units.map((u) => [u.id, u.code]));
  const filtered = Boolean(propertyId || unitId || channel || status);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
          <p className="text-sm text-muted-foreground">
            Reservations, owner and maintenance blocks, and open nights for every unit.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href="/calendar/sync">Calendar sync</Link>
          </Button>
          {canBook ? (
            <Button asChild>
              <Link href="/bookings/new">New booking</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <SyncBanner data={data} />

      {data.conflicts.length > 0 ? (
        <Alert variant="error">
          <div>
            <p className="font-medium">
              {data.conflicts.length === 1
                ? '1 conflict needs attention'
                : `${data.conflicts.length} conflicts need attention`}
            </p>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {data.conflicts.slice(0, 10).map((c, i) => (
                <li key={i}>
                  <span className="font-medium">{unitCode.get(c.unitId) ?? 'Unit'}</span>,{' '}
                  {shortDate(c.from)} → {shortDate(c.to)}: {c.message}{' '}
                  {c.items
                    .filter((it) => it.kind === 'booking')
                    .map((it) => (
                      <Link key={it.id} href={`/bookings/${it.id}`} className="underline">
                        {it.label}
                      </Link>
                    ))}
                </li>
              ))}
            </ul>
          </div>
        </Alert>
      ) : null}

      <form
        method="get"
        action="/calendar"
        className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
        aria-label="Calendar filters"
      >
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="date" value={date} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Property</span>
          <Select name="propertyId" defaultValue={propertyId}>
            <option value="">All properties</option>
            {propertiesRes.items.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Unit</span>
          <Select name="unitId" defaultValue={unitId}>
            <option value="">All units</option>
            {unitOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.propertyName}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Source</span>
          <Select name="channel" defaultValue={channel}>
            <option value="">All sources</option>
            {channelsRes.channels.map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Status</span>
          <Select name="status" defaultValue={status}>
            <option value="">Active (hide cancelled)</option>
            {BOOKING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit" variant="secondary">
            Apply
          </Button>
          {filtered ? (
            <Button asChild variant="ghost">
              <Link href={`/calendar${calendarQuery({ view, date })}`}>Clear</Link>
            </Button>
          ) : null}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="icon" aria-label={`Previous ${view}`}>
            <Link href={href({ date: range.prev })}>
              <ChevronLeftIcon aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={href({ date: summary.today })}>Today</Link>
          </Button>
          <Button asChild variant="outline" size="icon" aria-label={`Next ${view}`}>
            <Link href={href({ date: range.next })}>
              <ChevronRightIcon aria-hidden="true" />
            </Link>
          </Button>
          <h2 className="ml-2 text-lg font-semibold" aria-live="polite">
            {rangeLabel(view, range.from, range.to)}
          </h2>
        </div>
        <nav aria-label="Calendar view" className="inline-flex rounded-md border p-0.5">
          {CALENDAR_VIEWS.map((v) => (
            <Link
              key={v}
              href={href({ view: v })}
              aria-current={v === view ? 'page' : undefined}
              className={cn(
                'rounded px-3 py-1 text-sm',
                v === view ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
              )}
            >
              {VIEW_LABELS[v]}
            </Link>
          ))}
        </nav>
      </div>

      <CalendarBoard
        key={`${view}|${range.from}`}
        data={data}
        view={view}
        canBook={canBook}
        canBlock={canBlock}
        canWriteBookings={canBook}
      />
    </div>
  );
}

function SyncBanner({ data }: { data: CalendarData }) {
  const { feeds, stale, failing } = data.sync;
  if (feeds.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <RefreshCwIcon className="size-4 shrink-0" aria-hidden="true" />
        <span>
          No external calendars connected yet, so this calendar shows only what is entered here.{' '}
          <Link href="/calendar/sync" className="underline">
            Connect Airbnb, Booking.com or other calendars (iCal)
          </Link>
        </span>
      </p>
    );
  }
  if (stale === 0 && failing === 0) {
    const latest = feeds
      .map((f) => f.lastSuccessAt)
      .filter(Boolean)
      .sort()
      .at(0);
    return (
      <p className="flex items-center gap-2 text-sm text-success">
        <RefreshCwIcon className="size-4 shrink-0" aria-hidden="true" />
        {feeds.length} external calendar{feeds.length === 1 ? '' : 's'} up to date
        {latest ? ` (oldest sync ${new Date(latest).toLocaleString('en-IN')})` : ''}.{' '}
        <Link href="/calendar/sync" className="underline">
          Manage
        </Link>
      </p>
    );
  }
  return (
    <Alert variant="error">
      <p className="font-medium">External calendars may be out of date</p>
      <p className="text-sm">
        {stale > 0 ? `${stale} not synced recently` : ''}
        {stale > 0 && failing > 0 ? '; ' : ''}
        {failing > 0 ? `${failing} failing` : ''}. Nights blocked on other sites may not show here
        yet: check those extranets before confirming new stays.{' '}
        <Link href="/calendar/sync" className="underline">
          Open calendar sync
        </Link>
      </p>
      <ul className="mt-1 text-sm">
        {feeds
          .filter((f) => f.stale || f.lastError)
          .slice(0, 5)
          .map((f) => (
            <li key={f.id}>
              {f.label}:{' '}
              {f.lastSuccessAt
                ? `last synced ${new Date(f.lastSuccessAt).toLocaleString('en-IN')}`
                : 'never synced'}
              {f.lastError ? ` (${f.lastError})` : ''}
            </li>
          ))}
      </ul>
    </Alert>
  );
}
