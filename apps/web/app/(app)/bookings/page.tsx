import { CalendarDaysIcon, PlusIcon, SearchIcon, UploadIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LoadDemoBookingsButton } from '@/components/bookings/load-demo-bookings-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import {
  BOOKING_STATUSES,
  bookingsQuery,
  PAYMENT_LABELS,
  PAYMENT_VARIANTS,
  shortDate,
  STATUS_LABELS,
  STATUS_VARIANTS,
  type BookingList,
  type Channel,
} from '@/lib/bookings';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import type { PropertyList } from '@/lib/properties';
import { formatMoney } from '@/lib/properties';

export const metadata: Metadata = { title: 'Bookings' };

const PAGE_SIZE = 25;
const VIEWS = [
  ['upcoming', 'Current and upcoming'],
  ['all', 'All bookings'],
  ['past', 'Past stays'],
] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const q = one(sp.q).slice(0, 100);
  const status = (BOOKING_STATUSES as readonly string[]).includes(one(sp.status))
    ? one(sp.status)
    : '';
  const propertyId = /^[0-9a-f-]{36}$/.test(one(sp.propertyId)) ? one(sp.propertyId) : '';
  const channel = /^[a-z0-9_]{1,40}$/.test(one(sp.channel)) ? one(sp.channel) : '';
  const view = VIEWS.some(([v]) => v === one(sp.view)) ? one(sp.view) : 'upcoming';
  let from = DATE_RE.test(one(sp.from)) ? one(sp.from) : '';
  let to = DATE_RE.test(one(sp.to)) ? one(sp.to) : '';
  if (from && to && to <= from) to = '';
  const page = Math.max(1, Math.min(10_000, Number.parseInt(one(sp.page), 10) || 1));

  const [summary, channelsRes, propertiesRes] = await Promise.all([
    apiServer<{ today: string }>('/bookings/summary'),
    apiServer<{ channels: Channel[] }>('/bookings/channels'),
    apiServer<PropertyList>('/properties?status=all&pageSize=100'),
  ]);
  const today = summary.today;
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (propertyId) params.set('propertyId', propertyId);
  if (channel) params.set('channel', channel);
  if (view === 'upcoming' && !from && !to) from = today;
  if (view === 'past' && !to) to = today;
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  params.set('sort', view === 'past' ? '-check_in' : view === 'all' ? '-created' : 'check_in');
  const list = await apiServer<BookingList>(`/bookings?${params}`);

  const canWrite = hasPermission(me, 'bookings.write');
  const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
  const year = today.slice(0, 4);
  const keep = {
    q,
    status,
    propertyId,
    channel,
    view: view === 'upcoming' ? '' : view,
    from: DATE_RE.test(one(sp.from)) ? one(sp.from) : '',
    to: DATE_RE.test(one(sp.to)) ? one(sp.to) : '',
  };
  const filtered = Boolean(q || status || propertyId || channel || keep.from || keep.to);
  const empty = list.total === 0 && !filtered && view === 'all';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Bookings</h1>
          <p className="text-sm text-muted-foreground">
            Reservations, guests, payments and booking history.
          </p>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/bookings/import">
                <UploadIcon aria-hidden="true" /> Import bookings
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/bookings/new">
                <PlusIcon aria-hidden="true" /> New booking
              </Link>
            </Button>
          </div>
        ) : null}
      </div>

      <nav aria-label="Booking views" className="flex flex-wrap gap-2">
        {VIEWS.map(([v, label]) => (
          <Button key={v} asChild size="sm" variant={v === view ? 'secondary' : 'ghost'}>
            <Link
              href={`/bookings${bookingsQuery({ ...keep, view: v === 'upcoming' ? '' : v, from: '', to: '' })}`}
              aria-current={v === view ? 'page' : undefined}
            >
              {label}
            </Link>
          </Button>
        ))}
      </nav>

      <form role="search" action="/bookings" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {view !== 'upcoming' ? <input type="hidden" name="view" value={view} /> : null}
        <label htmlFor="q" className="sr-only">
          Search
        </label>
        <div className="relative sm:col-span-2">
          <SearchIcon
            className="absolute left-3 top-3 size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="q"
            name="q"
            defaultValue={q}
            placeholder="Guest, phone, reference or OTA ID"
            className="pl-9"
            maxLength={100}
          />
        </div>
        <label htmlFor="status" className="sr-only">
          Status
        </label>
        <Select id="status" name="status" defaultValue={status}>
          <option value="">Any status</option>
          {BOOKING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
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
        <label htmlFor="channel" className="sr-only">
          Source
        </label>
        <Select id="channel" name="channel" defaultValue={channel}>
          <option value="">All sources</option>
          {channelsRes.channels.map((c) => (
            <option key={c.key} value={c.key}>
              {c.name}
            </option>
          ))}
        </Select>
        <label htmlFor="from" className="sr-only">
          Staying from
        </label>
        <Input
          id="from"
          name="from"
          type="date"
          defaultValue={keep.from}
          title="Staying on or after"
        />
        <label htmlFor="to" className="sr-only">
          Staying before
        </label>
        <Input id="to" name="to" type="date" defaultValue={keep.to} title="Staying before" />
        <Button type="submit" variant="secondary">
          Filter
        </Button>
      </form>

      {list.items.length === 0 ? (
        empty || (list.total === 0 && !filtered) ? (
          <Card>
            <CardHeader>
              <CardTitle as="h2" className="flex items-center gap-2">
                <CalendarDaysIcon className="size-4 text-primary" aria-hidden="true" />
                {view === 'upcoming' ? 'No current or upcoming stays' : 'No bookings yet'}
              </CardTitle>
              <CardDescription>
                {canWrite
                  ? 'Add bookings by hand (including ones you take on OTA extranets), or load demo reservations on the sample inventory to explore.'
                  : 'Bookings will appear here once your team adds them.'}
              </CardDescription>
            </CardHeader>
            {canWrite ? (
              <CardContent className="flex flex-wrap items-start gap-2">
                <Button asChild size="sm">
                  <Link href="/bookings/new">New booking</Link>
                </Button>
                <LoadDemoBookingsButton />
              </CardContent>
            ) : null}
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">
            No bookings match.{' '}
            <Link href="/bookings" className="underline">
              Clear filters
            </Link>
          </p>
        )
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {list.items.map((b) => (
            <li key={b.id}>
              <Link
                href={`/bookings/${b.id}`}
                className="grid gap-1 p-4 hover:bg-accent sm:grid-cols-[9rem_1fr_auto] sm:items-center sm:gap-4"
              >
                <div className="flex flex-col">
                  <span className="text-sm font-medium tabular-nums">
                    {shortDate(b.checkIn, year)} → {shortDate(b.checkOut, year)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {b.nights} night{b.nights === 1 ? '' : 's'}
                    {b.checkIn === today
                      ? ' · arrives today'
                      : b.checkOut === today
                        ? ' · leaves today'
                        : ''}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{b.guestName ?? 'Guest'}</span>
                  <span className="truncate text-sm text-muted-foreground">
                    {b.propertyName} · {b.unitCode} · {b.channelName} ·{' '}
                    <span className="font-mono text-xs">{b.reference}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <Badge variant={STATUS_VARIANTS[b.status]}>{STATUS_LABELS[b.status]}</Badge>
                  {b.status !== 'cancelled' && b.status !== 'inquiry' ? (
                    <Badge variant={PAYMENT_VARIANTS[b.paymentStatus]}>
                      {PAYMENT_LABELS[b.paymentStatus]}
                    </Badge>
                  ) : null}
                  {b.grossAmount ? (
                    <span className="text-sm font-medium tabular-nums">
                      {formatMoney(b.grossAmount, b.currency)}
                    </span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {list.total > 0 ? (
        <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {list.total} booking{list.total === 1 ? '' : 's'} · page {page} of {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Button asChild variant="outline" size="sm">
                <Link href={`/bookings${bookingsQuery({ ...keep, page: page - 1 })}`}>
                  Previous
                </Link>
              </Button>
            ) : null}
            {page < pages ? (
              <Button asChild variant="outline" size="sm">
                <Link href={`/bookings${bookingsQuery({ ...keep, page: page + 1 })}`}>Next</Link>
              </Button>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
