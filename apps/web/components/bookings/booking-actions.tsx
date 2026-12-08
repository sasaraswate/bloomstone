'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage, isExternalBlockConflict } from '@/lib/api';
import { STATUS_LABELS, TRANSITION_LABELS, type Booking, type BookingStatus } from '@/lib/bookings';

/** Lifecycle buttons for a booking: only the moves the API allows from its current status. */
export function BookingActions({
  booking,
  onChanged,
}: {
  booking: Booking;
  /** Called after a successful change (e.g. to reload a panel). */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  /** A status change refused because another site's calendar shows the nights as taken. */
  const [external, setExternal] = useState<{ status: BookingStatus; message: string }>();

  const early = booking.today < booking.checkIn;
  const moves = booking.allowedTransitions.filter((s) => s !== 'cancelled');
  const disabledWhy = (s: BookingStatus) =>
    s === 'checked_in' && early
      ? `Check-in opens on ${booking.checkIn}`
      : s === 'checked_in' && booking.today >= booking.checkOut
        ? 'The stay has ended'
        : s === 'no_show' && early
          ? `Possible from ${booking.checkIn}`
          : undefined;

  async function move(status: BookingStatus, acceptExternalOverlap = false) {
    setBusy(true);
    setMsg(undefined);
    setExternal(undefined);
    try {
      await api(`/bookings/${booking.id}/status`, {
        method: 'POST',
        body: { status, ...(acceptExternalOverlap ? { acceptExternalOverlap: true } : {}) },
      });
      router.refresh();
      onChanged?.();
    } catch (e) {
      if (isExternalBlockConflict(e)) setExternal({ status, message: e.message });
      else setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      await api(`/bookings/${booking.id}/cancel`, { method: 'POST', body: { reason } });
      setCancelOpen(false);
      router.refresh();
      onChanged?.();
    } catch (err) {
      setMsg(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (booking.allowedTransitions.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {moves.map((s) => {
          const why = disabledWhy(s);
          return (
            <Button
              key={s}
              size="sm"
              variant={s === 'no_show' ? 'outline' : 'default'}
              disabled={busy || Boolean(why)}
              title={why}
              onClick={() => move(s)}
            >
              {TRANSITION_LABELS[s]}
              {why ? <span className="sr-only"> ({why})</span> : null}
            </Button>
          );
        })}
        {booking.allowedTransitions.includes('cancelled') ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setCancelOpen(true)}>
            Cancel booking
          </Button>
        ) : null}
      </div>
      {msg && !cancelOpen ? <Alert variant="error">{msg}</Alert> : null}
      {external ? (
        <div className="flex flex-col gap-2">
          <Alert variant="warning">{external.message}</Alert>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => move(external.status, true)}>
              I checked: {TRANSITION_LABELS[external.status].toLowerCase()} anyway
            </Button>
            <Button size="sm" variant="outline" onClick={() => setExternal(undefined)}>
              Keep as is
            </Button>
          </div>
        </div>
      ) : null}
      <Dialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel ${booking.reference}?`}
        description={`The ${STATUS_LABELS[booking.status].toLowerCase()} booking is kept for history and its dates are released. Record any refund under Payments.`}
        className="max-w-md"
      >
        <form onSubmit={cancel} className="flex flex-col gap-4">
          {msg ? <Alert variant="error">{msg}</Alert> : null}
          <FormField id="cancel-reason" label="Reason">
            <Textarea
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={3}
              maxLength={500}
              required
              rows={3}
            />
          </FormField>
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" disabled={busy || reason.trim().length < 3}>
              {busy ? 'Cancelling…' : 'Cancel booking'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              Keep booking
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
