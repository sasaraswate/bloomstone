import { ArrowLeftIcon, PencilIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { BookingActions } from '@/components/bookings/booking-actions';
import { EraseGuest } from '@/components/bookings/erase-guest';
import { PaymentsSection } from '@/components/bookings/payments-section';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  describeEvent,
  PAYMENT_LABELS,
  PAYMENT_VARIANTS,
  shortDate,
  STATUS_LABELS,
  STATUS_VARIANTS,
  type Booking,
} from '@/lib/bookings';
import { hasPermission } from '@/lib/me';
import { apiServerOptional, getMe } from '@/lib/me.server';
import { formatMoney } from '@/lib/properties';

export const metadata: Metadata = { title: 'Booking' };

function when(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso));
}

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const b = await apiServerOptional<Booking>(`/bookings/${id}`);
  if (!b) notFound();

  const canWrite = hasPermission(me, 'bookings.write');
  const canRemovePayments = hasPermission(me, 'finance.write');
  const canErase = hasPermission(me, 'privacy.manage');
  const tz = b.property.timeZone;
  const fmt = (v: string) => formatMoney(v, b.currency);
  const f = b.financials;
  const guests = [
    `${b.adults} adult${b.adults === 1 ? '' : 's'}`,
    b.children ? `${b.children} child${b.children === 1 ? '' : 'ren'}` : '',
    b.infants ? `${b.infants} infant${b.infants === 1 ? '' : 's'}` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const rows: [string, string, 'minus' | 'total' | 'plain'][] = f
    ? [
        [`Room revenue (${b.nights} night${b.nights === 1 ? '' : 's'})`, f.roomRevenue, 'plain'],
        ...(f.cleaningFee !== '0.00' ? [['Cleaning fee', f.cleaningFee, 'plain'] as const] : []),
        ...(f.extraFees !== '0.00' ? [['Extra fees', f.extraFees, 'plain'] as const] : []),
        ...(f.discountAmount !== '0.00' ? [['Discount', f.discountAmount, 'minus'] as const] : []),
        ...(f.taxLines.length
          ? f.taxLines.map((t) => [`${t.name} ${t.ratePercent}%`, t.amount, 'plain'] as const)
          : f.taxAmount !== '0.00'
            ? [['Tax', f.taxAmount, 'plain'] as const]
            : []),
        ['Guest pays (gross)', f.grossAmount, 'total'],
        ...(f.otaCommission !== '0.00'
          ? [['OTA commission', f.otaCommission, 'minus'] as const]
          : []),
        ...(f.paymentFees !== '0.00' ? [['Payment fees', f.paymentFees, 'minus'] as const] : []),
        ['You receive (net)', f.netAmount, 'total'],
      ].map((r) => [r[0], r[1], r[2]] as [string, string, 'minus' | 'total' | 'plain'])
    : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Link
          href="/bookings"
          className="flex items-center gap-1 text-sm text-muted-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Bookings
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">
                {b.guest?.fullName ?? 'Guest'}
              </h1>
              <Badge variant={STATUS_VARIANTS[b.status]}>{STATUS_LABELS[b.status]}</Badge>
              {b.status !== 'inquiry' && b.status !== 'cancelled' ? (
                <Badge variant={PAYMENT_VARIANTS[b.paymentStatus]}>
                  {PAYMENT_LABELS[b.paymentStatus]}
                </Badge>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{b.reference}</span> · {shortDate(b.checkIn)} →{' '}
              {shortDate(b.checkOut)} · {b.property.name}, {b.unit.code}
            </p>
          </div>
          {canWrite ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/bookings/${b.id}/edit`}>
                <PencilIcon aria-hidden="true" /> Edit
              </Link>
            </Button>
          ) : null}
        </div>
        {canWrite ? <BookingActions booking={b} /> : null}
      </div>

      {b.conflicts.length > 0 && b.status !== 'cancelled' && b.status !== 'no_show' ? (
        <Alert variant="error">
          Other bookings on this unit overlap these dates:{' '}
          {b.conflicts.map((c, i) => (
            <span key={c.id}>
              {i ? ', ' : ''}
              <Link href={`/bookings/${c.id}`} className="underline">
                {c.reference}
              </Link>{' '}
              ({STATUS_LABELS[c.status].toLowerCase()}, {shortDate(c.checkIn)} →{' '}
              {shortDate(c.checkOut)})
            </span>
          ))}
          . Only one of them can be confirmed.
        </Alert>
      ) : null}
      {b.status === 'cancelled' ? (
        <Alert>
          Cancelled{b.cancelledAt ? ` on ${when(b.cancelledAt, tz)}` : ''}:{' '}
          {b.cancellationReason ?? 'no reason given'}.
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle as="h2">Stay</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Property</dt>
              <dd>
                <Link href={`/properties/${b.property.id}`} className="hover:underline">
                  {b.property.name}
                </Link>
              </dd>
              <dt className="text-muted-foreground">Unit</dt>
              <dd>
                {b.unit.code} · {b.unit.name}
              </dd>
              <dt className="text-muted-foreground">Check-in</dt>
              <dd>
                {shortDate(b.checkIn)} from {b.property.checkInTime}
              </dd>
              <dt className="text-muted-foreground">Check-out</dt>
              <dd>
                {shortDate(b.checkOut)} by {b.property.checkOutTime}
              </dd>
              <dt className="text-muted-foreground">Nights</dt>
              <dd className="tabular-nums">{b.nights}</dd>
              <dt className="text-muted-foreground">Guests</dt>
              <dd>
                {guests} <span className="text-muted-foreground">(sleeps {b.unit.maxGuests})</span>
              </dd>
              <dt className="text-muted-foreground">Source</dt>
              <dd>
                {b.channel.name}
                {b.externalBookingId ? (
                  <span className="text-muted-foreground"> · ID {b.externalBookingId}</span>
                ) : null}
              </dd>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">Guest</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Name</dt>
              <dd>{b.guest?.fullName ?? '—'}</dd>
              <dt className="text-muted-foreground">Phone</dt>
              <dd>
                {b.guest?.phone ? (
                  <a href={`tel:${b.guest.phone}`} className="hover:underline">
                    {b.guest.phone}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">
                {b.guest?.email ? (
                  <a href={`mailto:${b.guest.email}`} className="hover:underline">
                    {b.guest.email}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt className="text-muted-foreground">Country</dt>
              <dd>{b.guest?.countryCode ?? '—'}</dd>
            </dl>
            {b.internalNotes ? (
              <div className="mt-4 rounded-md border bg-muted/40 p-3 text-sm">
                <p className="mb-1 text-xs font-medium text-muted-foreground">Internal notes</p>
                <p className="whitespace-pre-wrap">{b.internalNotes}</p>
              </div>
            ) : null}
            {b.guest?.erasedAt ? (
              <p className="mt-4 text-sm text-muted-foreground">
                This guest’s personal data was erased on request on{' '}
                {new Date(b.guest.erasedAt).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
                .
              </p>
            ) : b.guest && canErase ? (
              <EraseGuest guestId={b.guest.id} guestName={b.guest.fullName} />
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">Amounts</CardTitle>
            <CardDescription>Totals are calculated by the server from these parts.</CardDescription>
          </CardHeader>
          <CardContent>
            {f ? (
              <table className="w-full text-sm">
                <caption className="sr-only">Financial breakdown in {b.currency}</caption>
                <tbody>
                  {rows.map(([label, amount, kind]) => (
                    <tr key={label} className={kind === 'total' ? 'border-t font-medium' : ''}>
                      <th
                        scope="row"
                        className={`py-1 text-left font-normal ${kind === 'total' ? 'font-medium' : 'text-muted-foreground'}`}
                      >
                        {label}
                      </th>
                      <td className="py-1 text-right tabular-nums">
                        {kind === 'minus' ? '−' : ''}
                        {fmt(amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {f && f.taxAmount !== '0.00' ? (
              // Pilot defect D-03: explain why reports show less than "You receive".
              <p className="mt-2 text-xs text-muted-foreground">
                You receive includes {fmt(f.taxAmount)} tax collected for the government. Reports
                count revenue without tax.
              </p>
            ) : null}
            {f ? null : <p className="text-sm text-muted-foreground">No amounts recorded.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">Payments</CardTitle>
          </CardHeader>
          <CardContent>
            <PaymentsSection booking={b} canWrite={canWrite} canRemove={canRemovePayments} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle as="h2">History</CardTitle>
          <CardDescription>
            Every change to this booking, newest first. Kept permanently.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-3 text-sm">
            {b.events.map((e) => (
              <li key={e.id} className="flex flex-col border-l-2 pl-3">
                <span>{describeEvent(e)}</span>
                <span className="text-xs text-muted-foreground">
                  {when(e.occurredAt, tz)}
                  {e.actorName
                    ? ` · ${e.actorName}`
                    : e.eventType === 'seeded'
                      ? ' · demo data'
                      : ''}
                </span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
