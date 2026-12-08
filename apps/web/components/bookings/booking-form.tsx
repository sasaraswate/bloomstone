'use client';

import { SaveIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage, isExternalBlockConflict } from '@/lib/api';
import {
  fromPaise,
  nightsBetween,
  previewTotals,
  roomTotal,
  toPaise,
  type BookableUnit,
  type Booking,
  type Channel,
} from '@/lib/bookings';
import { formatMoney } from '@/lib/properties';

type Mode =
  | { kind: 'create'; defaultCheckIn: string; defaultCheckOut?: string }
  | { kind: 'edit'; booking: Booking };

const CREATE_STATUSES = [
  ['confirmed', 'Confirmed (blocks the dates)'],
  ['pending', 'Pending (waiting for payment or approval)'],
  ['inquiry', 'Inquiry (not committed)'],
] as const;

function initialState(mode: Mode, units: BookableUnit[]) {
  if (mode.kind === 'edit') {
    const b = mode.booking;
    const f = b.financials;
    const lines = f?.taxLines ?? [];
    const nightly =
      f && b.nights > 0
        ? fromPaise((toPaise(f.roomRevenue)! + BigInt(b.nights) / 2n) / BigInt(b.nights))
        : b.unit.baseRate;
    return {
      unitId: b.unit.id,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      adults: String(b.adults),
      children: String(b.children),
      infants: String(b.infants),
      fullName: b.guest?.fullName ?? '',
      email: b.guest?.email ?? '',
      phone: b.guest?.phone ?? '',
      countryCode: b.guest?.countryCode ?? '',
      channelKey: b.channelKey,
      externalBookingId: b.externalBookingId ?? '',
      status: b.status,
      nightly,
      roomRevenue: f?.roomRevenue ?? '0.00',
      cleaningFee: f?.cleaningFee ?? '0.00',
      extraFees: f?.extraFees ?? '0.00',
      discountAmount: f?.discountAmount ?? '0.00',
      taxName: lines.map((l) => l.name).join(' + ') || 'GST',
      taxPercent: lines.length
        ? String(Number(lines.reduce((s, l) => s + Number(l.ratePercent), 0).toFixed(2)))
        : '',
      taxAmount: lines.length ? '0.00' : (f?.taxAmount ?? '0.00'),
      otaCommission: f?.otaCommission ?? '0.00',
      paymentFees: f?.paymentFees ?? '0.00',
      internalNotes: b.internalNotes ?? '',
    };
  }
  const u = units[0];
  return {
    unitId: u?.id ?? '',
    checkIn: mode.defaultCheckIn,
    checkOut: mode.defaultCheckOut ?? '',
    adults: '2',
    children: '0',
    infants: '0',
    fullName: '',
    email: '',
    phone: '',
    countryCode: '',
    channelKey: 'manual',
    externalBookingId: '',
    status: 'confirmed',
    nightly: u?.baseRate ?? '',
    roomRevenue: '',
    cleaningFee: '',
    extraFees: '',
    discountAmount: '',
    taxName: 'GST',
    taxPercent: '',
    taxAmount: '',
    otaCommission: '',
    paymentFees: '',
    internalNotes: '',
  };
}

/**
 * Create or edit a booking. Money is previewed here with the same maths as the server; the
 * server recomputes every total and is the source of truth.
 */
export function BookingForm({
  mode,
  units,
  channels,
}: {
  mode: Mode;
  units: BookableUnit[];
  channels: Channel[];
}) {
  const router = useRouter();
  const editing = mode.kind === 'edit' ? mode.booking : null;
  const stayEditable = editing ? editing.stayEditable : true;
  const checkedIn = editing?.status === 'checked_in';
  const [f, setF] = useState(() => initialState(mode, units));
  const [roomTouched, setRoomTouched] = useState(Boolean(editing));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [quoteNote, setQuoteNote] = useState<string>();
  /** Set when another site's calendar shows the nights as taken (pilot defect D-02). */
  const [external, setExternal] = useState<string>();
  const [acceptExternal, setAcceptExternal] = useState(false);
  // The form is long and the user is at the Save button: bring any message into view
  // (pilot defect D-04).
  const msgRef = useRef<HTMLDivElement>(null);
  const externalRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (msg) msgRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [msg]);
  useEffect(() => {
    if (external) externalRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [external]);

  /** Fill room revenue from the unit's nightly prices (Pricing), night by night. */
  async function fillFromCalendar() {
    setQuoteNote(undefined);
    try {
      const q = await api<{ total: string; averageNightly: string; warnings: string[] }>(
        `/pricing/quote?unitId=${f.unitId}&checkIn=${f.checkIn}&checkOut=${f.checkOut}`,
      );
      setRoomTouched(true);
      setF((prev) => ({ ...prev, nightly: q.averageNightly, roomRevenue: q.total }));
      setQuoteNote(
        [`Room revenue set from the price calendar (${nights} nights).`, ...q.warnings].join(' '),
      );
    } catch (e) {
      setQuoteNote(errorMessage(e));
    }
  }

  const unit = units.find((u) => u.id === f.unitId) ?? (editing ? null : undefined);
  const currency = editing?.currency ?? unit?.currency ?? 'INR';
  const nights = nightsBetween(f.checkIn, f.checkOut);
  const room = roomTouched ? f.roomRevenue : roomTotal(f.nightly, nights);
  const totals = useMemo(
    () =>
      previewTotals({
        roomRevenue: room,
        cleaningFee: f.cleaningFee,
        extraFees: f.extraFees,
        discountAmount: f.discountAmount,
        taxPercent: f.taxPercent,
        taxAmount: f.taxAmount,
        otaCommission: f.otaCommission,
        paymentFees: f.paymentFees,
      }),
    [room, f],
  );

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((prev) => ({ ...prev, [k]: e.target.value }));

  // Units grouped by property for the picker; same currency only once a booking exists.
  const groups = useMemo(() => {
    const m = new Map<string, BookableUnit[]>();
    for (const u of units) {
      if (editing && u.currency !== editing.currency) continue;
      m.set(u.propertyName, [...(m.get(u.propertyName) ?? []), u]);
    }
    return [...m.entries()];
  }, [units, editing]);

  function chooseUnit(id: string) {
    const u = units.find((x) => x.id === id);
    setF((prev) => ({
      ...prev,
      unitId: id,
      nightly: !roomTouched && u ? u.baseRate : prev.nightly,
    }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (stayEditable && nights <= 0) {
      setErrors({ checkOut: 'Check-out must be after check-in' });
      setMsg('Check-out must be after check-in.');
      return;
    }
    setBusy(true);
    setErrors({});
    setMsg(undefined);
    const money = (v: string) => (v.trim() === '' ? '0' : v.trim());
    const financials = {
      roomRevenue: money(room),
      cleaningFee: money(f.cleaningFee),
      extraFees: money(f.extraFees),
      discountAmount: money(f.discountAmount),
      ...(f.taxPercent.trim()
        ? { taxLines: [{ name: f.taxName.trim() || 'Tax', ratePercent: f.taxPercent.trim() }] }
        : { taxAmount: money(f.taxAmount), taxLines: [] }),
      otaCommission: money(f.otaCommission),
      paymentFees: money(f.paymentFees),
    };
    const guest = {
      fullName: f.fullName,
      email: f.email,
      phone: f.phone,
      countryCode: f.countryCode,
    };
    const stay = {
      ...(checkedIn ? {} : { unitId: f.unitId, checkIn: f.checkIn }),
      checkOut: f.checkOut,
      adults: Number(f.adults),
      children: Number(f.children || 0),
      infants: Number(f.infants || 0),
      channelKey: f.channelKey,
      externalBookingId: f.externalBookingId,
      ...(acceptExternal ? { acceptExternalOverlap: true } : {}),
    };
    try {
      if (editing) {
        await api(`/bookings/${editing.id}`, {
          method: 'PATCH',
          body: {
            ...(stayEditable ? stay : {}),
            guest,
            internalNotes: f.internalNotes,
            financials,
          },
        });
        router.push(`/bookings/${editing.id}`);
      } else {
        const created = await api<{ id: string }>('/bookings', {
          method: 'POST',
          body: { ...stay, status: f.status, guest, internalNotes: f.internalNotes, financials },
        });
        router.push(`/bookings/${created.id}`);
      }
      router.refresh();
    } catch (err) {
      if (isExternalBlockConflict(err)) {
        setExternal(err.message);
        setAcceptExternal(false);
        setBusy(false);
        return;
      }
      const fields = err instanceof ApiClientError ? err.fieldErrors : {};
      setErrors(fields);
      const first = Object.values(fields)[0];
      setMsg(first ? `Please check the form: ${first}` : errorMessage(err));
      setBusy(false);
    }
  }

  const err = (k: string) => errors[k];
  const invalid = (k: string) => (errors[k] ? true : undefined);
  const fmt = (v: string) => formatMoney(v, currency);

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      {msg ? (
        <div ref={msgRef}>
          <Alert variant="error">{msg}</Alert>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Stay</CardTitle>
          <CardDescription>
            {!stayEditable
              ? 'This booking is closed: its dates, unit and guests can no longer change.'
              : checkedIn
                ? 'The guest is checked in: only the check-out date and guest counts can change.'
                : 'Dates are local to the property. Check-out is the day the guest leaves.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField id="bk-unit" label="Unit" error={err('unitId')}>
            <Select
              id="bk-unit"
              value={f.unitId}
              onChange={(e) => chooseUnit(e.target.value)}
              disabled={!stayEditable || checkedIn}
              required
              aria-invalid={invalid('unitId')}
            >
              {editing && !units.some((u) => u.id === editing.unit.id) ? (
                <option value={editing.unit.id}>
                  {editing.property.name} · {editing.unit.code} {editing.unit.name}
                </option>
              ) : null}
              {groups.map(([name, list]) => (
                <optgroup key={name} label={name}>
                  {list.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code} · {u.name} (sleeps {u.maxGuests})
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </FormField>
          {mode.kind === 'create' ? (
            <FormField id="bk-status" label="Status">
              <Select id="bk-status" value={f.status} onChange={set('status')}>
                {CREATE_STATUSES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : (
            <div />
          )}
          <FormField id="bk-in" label="Check-in" error={err('checkIn')}>
            <Input
              id="bk-in"
              type="date"
              value={f.checkIn}
              onChange={(e) => {
                setRoomTouched(false); // a new length of stay is re-priced at the nightly rate
                set('checkIn')(e);
              }}
              disabled={!stayEditable || checkedIn}
              required
              aria-invalid={invalid('checkIn')}
            />
          </FormField>
          <FormField
            id="bk-out"
            label="Check-out"
            hint={nights > 0 ? `${nights} night${nights === 1 ? '' : 's'}` : undefined}
            error={err('checkOut')}
          >
            <Input
              id="bk-out"
              type="date"
              value={f.checkOut}
              min={f.checkIn || undefined}
              onChange={(e) => {
                setRoomTouched(false);
                set('checkOut')(e);
              }}
              disabled={!stayEditable}
              required
              aria-invalid={invalid('checkOut')}
            />
          </FormField>
          <div className="grid grid-cols-3 gap-3 sm:col-span-2">
            <FormField id="bk-adults" label="Adults" error={err('adults')}>
              <Input
                id="bk-adults"
                type="number"
                min={1}
                max={50}
                value={f.adults}
                onChange={set('adults')}
                disabled={!stayEditable}
                required
                aria-invalid={invalid('adults')}
              />
            </FormField>
            <FormField id="bk-children" label="Children" error={err('children')}>
              <Input
                id="bk-children"
                type="number"
                min={0}
                max={50}
                value={f.children}
                onChange={set('children')}
                disabled={!stayEditable}
              />
            </FormField>
            <FormField id="bk-infants" label="Infants" hint="Not counted" error={err('infants')}>
              <Input
                id="bk-infants"
                type="number"
                min={0}
                max={20}
                value={f.infants}
                onChange={set('infants')}
                disabled={!stayEditable}
              />
            </FormField>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Guest</CardTitle>
          <CardDescription>
            Only what you need to run the stay. Do not enter ID or card numbers here.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField id="bk-name" label="Full name" error={err('guest.fullName')}>
            <Input
              id="bk-name"
              value={f.fullName}
              onChange={set('fullName')}
              required
              maxLength={120}
              autoComplete="off"
              aria-invalid={invalid('guest.fullName')}
            />
          </FormField>
          <FormField id="bk-phone" label="Phone (optional)" error={err('guest.phone')}>
            <Input
              id="bk-phone"
              type="tel"
              value={f.phone}
              onChange={set('phone')}
              maxLength={20}
              placeholder="+91 98xxx xxxxx"
              autoComplete="off"
              aria-invalid={invalid('guest.phone')}
            />
          </FormField>
          <FormField id="bk-email" label="Email (optional)" error={err('guest.email')}>
            <Input
              id="bk-email"
              type="email"
              value={f.email}
              onChange={set('email')}
              maxLength={254}
              autoComplete="off"
              aria-invalid={invalid('guest.email')}
            />
          </FormField>
          <FormField
            id="bk-country"
            label="Country (optional)"
            hint="Two letters, e.g. IN"
            error={err('guest.countryCode')}
          >
            <Input
              id="bk-country"
              value={f.countryCode}
              onChange={set('countryCode')}
              maxLength={2}
              autoComplete="off"
              aria-invalid={invalid('guest.countryCode')}
            />
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Source</CardTitle>
          <CardDescription>
            Where the booking came from. For an OTA booking typed in from its extranet, add the
            OTA&apos;s booking ID so it can never be entered twice.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField id="bk-channel" label="Booking source" error={err('channelKey')}>
            <Select
              id="bk-channel"
              value={f.channelKey}
              onChange={set('channelKey')}
              disabled={!stayEditable}
            >
              {channels.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="bk-ext"
            label="Source booking ID (optional)"
            error={err('externalBookingId')}
          >
            <Input
              id="bk-ext"
              value={f.externalBookingId}
              onChange={set('externalBookingId')}
              maxLength={100}
              disabled={!stayEditable}
              autoComplete="off"
              aria-invalid={invalid('externalBookingId')}
            />
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Amounts ({currency})</CardTitle>
          <CardDescription>
            Room revenue is nightly rate × nights unless you type a total. Tax rates are yours to
            enter: they depend on the tariff and change over time.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="bk-nightly"
            label="Nightly rate"
            hint={unit ? `Unit base rate ${fmt(unit.baseRate)}` : undefined}
          >
            <Input
              id="bk-nightly"
              inputMode="decimal"
              value={f.nightly}
              onChange={(e) => {
                setRoomTouched(false);
                set('nightly')(e);
              }}
            />
          </FormField>
          <FormField
            id="bk-room"
            label="Room revenue (total)"
            hint={roomTouched ? 'Typed total' : 'Calculated'}
            error={err('financials.roomRevenue')}
          >
            <Input
              id="bk-room"
              inputMode="decimal"
              value={room}
              onChange={(e) => {
                setRoomTouched(true);
                setF((prev) => ({ ...prev, roomRevenue: e.target.value }));
              }}
              aria-invalid={invalid('financials.roomRevenue')}
            />
          </FormField>
          {stayEditable ? (
            <div className="flex flex-col gap-1 sm:col-span-2">
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={fillFromCalendar}
                  disabled={!f.unitId || nights <= 0}
                >
                  Use calendar prices
                </Button>
              </div>
              {quoteNote ? (
                <p className="text-xs text-muted-foreground" role="status">
                  {quoteNote}
                </p>
              ) : null}
            </div>
          ) : null}
          <FormField id="bk-cleaning" label="Cleaning fee" error={err('financials.cleaningFee')}>
            <Input
              id="bk-cleaning"
              inputMode="decimal"
              value={f.cleaningFee}
              onChange={set('cleaningFee')}
              placeholder="0"
            />
          </FormField>
          <FormField
            id="bk-extra"
            label="Extra fees"
            hint="Extra guest, meals, transfers…"
            error={err('financials.extraFees')}
          >
            <Input
              id="bk-extra"
              inputMode="decimal"
              value={f.extraFees}
              onChange={set('extraFees')}
              placeholder="0"
            />
          </FormField>
          <FormField id="bk-discount" label="Discount" error={err('financials.discountAmount')}>
            <Input
              id="bk-discount"
              inputMode="decimal"
              value={f.discountAmount}
              onChange={set('discountAmount')}
              placeholder="0"
              aria-invalid={invalid('financials.discountAmount')}
            />
          </FormField>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <FormField id="bk-taxname" label="Tax name">
              <Input id="bk-taxname" value={f.taxName} onChange={set('taxName')} maxLength={40} />
            </FormField>
            <FormField id="bk-taxpct" label="Rate %">
              <Input
                id="bk-taxpct"
                inputMode="decimal"
                value={f.taxPercent}
                onChange={set('taxPercent')}
                placeholder="—"
              />
            </FormField>
          </div>
          {f.taxPercent.trim() === '' ? (
            <FormField
              id="bk-tax"
              label="Tax amount"
              hint="Or enter a rate % above"
              error={err('financials.taxAmount')}
            >
              <Input
                id="bk-tax"
                inputMode="decimal"
                value={f.taxAmount}
                onChange={set('taxAmount')}
                placeholder="0"
              />
            </FormField>
          ) : null}
          <FormField
            id="bk-commission"
            label="OTA commission"
            hint="What the booking source keeps"
            error={err('financials.otaCommission')}
          >
            <Input
              id="bk-commission"
              inputMode="decimal"
              value={f.otaCommission}
              onChange={set('otaCommission')}
              placeholder="0"
            />
          </FormField>
          <FormField
            id="bk-fees"
            label="Payment fees"
            hint="Gateway or bank charges"
            error={err('financials.paymentFees')}
          >
            <Input
              id="bk-fees"
              inputMode="decimal"
              value={f.paymentFees}
              onChange={set('paymentFees')}
              placeholder="0"
            />
          </FormField>

          <dl
            className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2"
            aria-live="polite"
          >
            {totals.ok ? (
              <>
                <dt className="text-muted-foreground">Taxable amount</dt>
                <dd className="text-right tabular-nums">{fmt(totals.taxable)}</dd>
                <dt className="text-muted-foreground">Tax</dt>
                <dd className="text-right tabular-nums">{fmt(totals.tax)}</dd>
                <dt className="font-medium">Guest pays (gross)</dt>
                <dd className="text-right font-medium tabular-nums">{fmt(totals.gross)}</dd>
                <dt className="text-muted-foreground">You receive (net)</dt>
                <dd className="text-right tabular-nums">{fmt(totals.net)}</dd>
              </>
            ) : (
              <dd className="col-span-2 text-destructive">{totals.error}</dd>
            )}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Internal notes</CardTitle>
          <CardDescription>Visible to your team only.</CardDescription>
        </CardHeader>
        <CardContent>
          <FormField id="bk-notes" label="Notes" error={err('internalNotes')}>
            <Textarea
              id="bk-notes"
              value={f.internalNotes}
              onChange={set('internalNotes')}
              maxLength={5000}
              rows={3}
            />
          </FormField>
        </CardContent>
      </Card>

      {external ? (
        <div ref={externalRef} className="flex flex-col gap-2">
          <Alert variant="warning">{external}</Alert>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={acceptExternal}
              onChange={(e) => setAcceptExternal(e.target.checked)}
            />
            I checked the other site: these nights are free there. Save anyway.
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !totals.ok || (!editing && !f.unitId)}>
          <SaveIcon aria-hidden="true" />
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Create booking'}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
