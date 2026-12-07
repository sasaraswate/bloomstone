'use client';

import { ExternalLinkIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { BookingActions } from '@/components/bookings/booking-actions';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  addDays,
  nightsBetween,
  PAYMENT_LABELS,
  PAYMENT_VARIANTS,
  shortDate,
  STATUS_LABELS,
  STATUS_VARIANTS,
  type Booking,
} from '@/lib/bookings';
import { BLOCK_LABELS, type CalendarBlock, type CalendarUnit } from '@/lib/calendar';
import { formatMoney } from '@/lib/properties';

/** Booking summary loaded from the API, with the lifecycle actions. */
export function BookingPanelBody({ id, canWrite }: { id: string; canWrite: boolean }) {
  const [b, setB] = useState<Booking | null>(null);
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    api<Booking>(`/bookings/${id}`)
      .then((r) => live && setB(r))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [id, version]);

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!b) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const fmt = (v: string) => formatMoney(v, b.currency);
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-wrap gap-2">
        <Badge variant={STATUS_VARIANTS[b.status]}>{STATUS_LABELS[b.status]}</Badge>
        {b.status !== 'inquiry' && b.status !== 'cancelled' ? (
          <Badge variant={PAYMENT_VARIANTS[b.paymentStatus]}>
            {PAYMENT_LABELS[b.paymentStatus]}
          </Badge>
        ) : null}
        <span className="font-mono text-xs text-muted-foreground">{b.reference}</span>
      </div>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-muted-foreground">Check-in</dt>
        <dd>
          {shortDate(b.checkIn)} from {b.property.checkInTime}
        </dd>
        <dt className="text-muted-foreground">Check-out</dt>
        <dd>
          {shortDate(b.checkOut)} by {b.property.checkOutTime}
        </dd>
        <dt className="text-muted-foreground">Nights</dt>
        <dd>{b.nights}</dd>
        <dt className="text-muted-foreground">Unit</dt>
        <dd>
          {b.property.name} · {b.unit.code}
        </dd>
        <dt className="text-muted-foreground">Guests</dt>
        <dd>
          {b.adults} adult{b.adults === 1 ? '' : 's'}
          {b.children ? `, ${b.children} child${b.children === 1 ? '' : 'ren'}` : ''}
        </dd>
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
        <dt className="text-muted-foreground">Source</dt>
        <dd>
          {b.channel.name}
          {b.externalBookingId ? ` · ${b.externalBookingId}` : ''}
        </dd>
        {b.financials ? (
          <>
            <dt className="text-muted-foreground">Total</dt>
            <dd className="tabular-nums">{fmt(b.financials.grossAmount)}</dd>
            <dt className="text-muted-foreground">Received</dt>
            <dd className="tabular-nums">
              {fmt(b.balance.paid)}
              {b.balance.due !== '0.00' && b.status !== 'cancelled' && b.status !== 'no_show'
                ? ` · ${fmt(b.balance.due)} due`
                : ''}
            </dd>
          </>
        ) : null}
      </dl>
      {b.internalNotes ? (
        <p className="whitespace-pre-wrap rounded-md border bg-muted/40 p-2">{b.internalNotes}</p>
      ) : null}
      {b.conflicts.length ? (
        <Alert variant="error">
          Overlaps {b.conflicts.map((c) => c.reference).join(', ')} on this unit.
        </Alert>
      ) : null}
      {canWrite ? <BookingActions booking={b} onChanged={() => setVersion((v) => v + 1)} /> : null}
      <Button asChild variant="outline" size="sm" className="self-start">
        <Link href={`/bookings/${b.id}`}>
          <ExternalLinkIcon aria-hidden="true" /> Open booking
        </Link>
      </Button>
    </div>
  );
}

const MANUAL_TYPES = ['owner', 'maintenance', 'hold'] as const;

/** Block details; owner/maintenance/hold blocks can be changed or removed. */
export function BlockPanelBody({
  block,
  unit,
  canWrite,
  onDone,
}: {
  block: CalendarBlock;
  unit?: CalendarUnit;
  canWrite: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [f, setF] = useState({
    blockType: block.blockType,
    startDate: block.startDate,
    endDate: block.endDate,
    reason: block.reason ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const editable = canWrite && block.blockType !== 'external';

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      await api(`/blocks/${block.id}`, { method: 'PATCH', body: f });
      router.refresh();
      onDone();
    } catch (err) {
      setMsg(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm('Remove this block and release its nights?')) return;
    setBusy(true);
    try {
      await api(`/blocks/${block.id}/cancel`, { method: 'POST' });
      router.refresh();
      onDone();
    } catch (err) {
      setMsg(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-muted-foreground">
        {unit ? `${unit.propertyName} · ${unit.code}. ` : ''}
        Blocks the nights from {shortDate(block.startDate)} until {shortDate(block.endDate)} (
        {nightsBetween(block.startDate, block.endDate)} night
        {nightsBetween(block.startDate, block.endDate) === 1 ? '' : 's'}); the unit is free again on{' '}
        {shortDate(block.endDate)}.
      </p>
      {block.blockType === 'external' ? (
        <Alert>
          Imported from an external calendar
          {block.externalSummary ? ` (“${block.externalSummary}”)` : ''}. It changes only when that
          calendar changes. It does not block bookings here, but an overlap with a stay is flagged
          as a possible double booking.{' '}
          <Link href="/calendar/sync" className="underline">
            Manage calendar sync
          </Link>
        </Alert>
      ) : null}
      {msg ? <Alert variant="error">{msg}</Alert> : null}
      {editable ? (
        <form onSubmit={save} className="flex flex-col gap-3">
          <FormField id="blk-type" label="Type">
            <Select
              id="blk-type"
              value={f.blockType}
              onChange={(e) => setF({ ...f, blockType: e.target.value as typeof f.blockType })}
            >
              {MANUAL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {BLOCK_LABELS[t]}
                </option>
              ))}
            </Select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="blk-start" label="First night">
              <Input
                id="blk-start"
                type="date"
                value={f.startDate}
                onChange={(e) => setF({ ...f, startDate: e.target.value })}
                required
              />
            </FormField>
            <FormField id="blk-end" label="Free again on">
              <Input
                id="blk-end"
                type="date"
                value={f.endDate}
                min={addDays(f.startDate, 1)}
                onChange={(e) => setF({ ...f, endDate: e.target.value })}
                required
              />
            </FormField>
          </div>
          <FormField id="blk-reason" label="Reason (optional)">
            <Textarea
              id="blk-reason"
              rows={2}
              maxLength={500}
              value={f.reason}
              onChange={(e) => setF({ ...f, reason: e.target.value })}
            />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Save block
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={remove} disabled={busy}>
              Remove block
            </Button>
          </div>
        </form>
      ) : (
        <p>{block.reason ?? ''}</p>
      )}
    </div>
  );
}

interface Availability {
  available: boolean;
  dates: {
    date: string;
    state: string;
    reference?: string;
    blockType?: string;
    tentative: string[];
  }[];
}

/** Create a booking or block from a calendar cell. Availability comes from the server. */
export function CreatePanelBody({
  unit,
  date,
  canBook,
  canBlock,
  onDone,
}: {
  unit: CalendarUnit;
  date: string;
  canBook: boolean;
  canBlock: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<'booking' | 'block'>(canBook ? 'booking' : 'block');
  const [start, setStart] = useState(date);
  const [end, setEnd] = useState(addDays(date, 1));
  const [blockType, setBlockType] = useState<(typeof MANUAL_TYPES)[number]>('owner');
  const [reason, setReason] = useState('');
  const [avail, setAvail] = useState<Availability | null>(null);
  const [availError, setAvailError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const valid = end > start && nightsBetween(start, end) <= 366;

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setAvail(null);
    setAvailError(undefined);
    api<Availability>(`/availability?unitId=${unit.id}&from=${start}&to=${end}`)
      .then((r) => live && setAvail(r))
      .catch((e) => live && setAvailError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [unit.id, start, end, valid]);

  const taken = avail?.dates.filter((d) => d.state !== 'available') ?? [];
  const tentative = [...new Set(avail?.dates.flatMap((d) => d.tentative) ?? [])];

  async function createBlock(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      await api('/blocks', {
        method: 'POST',
        body: { unitId: unit.id, blockType, startDate: start, endDate: end, reason },
      });
      router.refresh();
      onDone();
    } catch (err) {
      const first = err instanceof ApiClientError ? Object.values(err.fieldErrors)[0] : undefined;
      setMsg(first ?? errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-muted-foreground">
        {unit.propertyName} · {unit.code} {unit.name}
      </p>
      {canBook && canBlock ? (
        <div role="radiogroup" aria-label="What to create" className="flex gap-2">
          {(['booking', 'block'] as const).map((k) => (
            <Button
              key={k}
              type="button"
              size="sm"
              role="radio"
              aria-checked={kind === k}
              variant={kind === k ? 'secondary' : 'ghost'}
              onClick={() => setKind(k)}
            >
              {k === 'booking' ? 'Booking' : 'Block dates'}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <FormField id="new-start" label={kind === 'booking' ? 'Check-in' : 'First night'}>
          <Input
            id="new-start"
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </FormField>
        <FormField
          id="new-end"
          label={kind === 'booking' ? 'Check-out' : 'Free again on'}
          error={valid ? undefined : 'Must be after the first date'}
        >
          <Input
            id="new-end"
            type="date"
            value={end}
            min={addDays(start, 1)}
            onChange={(e) => setEnd(e.target.value)}
          />
        </FormField>
      </div>
      <div aria-live="polite">
        {!valid ? null : availError ? (
          <Alert variant="error">{availError}</Alert>
        ) : !avail ? (
          <p className="text-muted-foreground">Checking availability…</p>
        ) : avail.available ? (
          <Alert variant="success">
            Available for {avail.dates.length} night{avail.dates.length === 1 ? '' : 's'}.
            {tentative.length
              ? ` Unconfirmed request${tentative.length === 1 ? '' : 's'} on these dates: ${tentative.join(', ')}.`
              : ''}
          </Alert>
        ) : (
          <Alert variant="error">
            Not available:{' '}
            {taken
              .map(
                (d) =>
                  `${shortDate(d.date)} ${d.state === 'booked' ? `(${d.reference})` : d.state === 'blocked' ? `(${d.blockType} block)` : `(${d.state})`}`,
              )
              .join(', ')}
            .
          </Alert>
        )}
      </div>
      {msg ? <Alert variant="error">{msg}</Alert> : null}
      {kind === 'booking' ? (
        <Button asChild disabled={!valid} className="self-start">
          <Link href={`/bookings/new?unitId=${unit.id}&checkIn=${start}&checkOut=${end}`}>
            Continue to booking form
          </Link>
        </Button>
      ) : (
        <form onSubmit={createBlock} className="flex flex-col gap-3">
          <FormField id="new-type" label="Type">
            <Select
              id="new-type"
              value={blockType}
              onChange={(e) => setBlockType(e.target.value as typeof blockType)}
            >
              {MANUAL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {BLOCK_LABELS[t]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="new-reason" label="Reason (optional)">
            <Textarea
              id="new-reason"
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <Button type="submit" disabled={busy || !valid} className="self-start">
            {busy ? 'Saving…' : 'Block these dates'}
          </Button>
        </form>
      )}
    </div>
  );
}
