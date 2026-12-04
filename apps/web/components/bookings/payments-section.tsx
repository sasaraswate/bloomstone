'use client';

import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import { METHOD_LABELS, PAYMENT_METHODS, type Booking } from '@/lib/bookings';
import { formatDate } from '@/lib/format';
import { formatMoney } from '@/lib/properties';

/** Payment and refund records (no card data, ever) and the balance they leave. */
export function PaymentsSection({
  booking,
  canWrite,
  canRemove,
}: {
  booking: Booking;
  canWrite: boolean;
  canRemove: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    kind: 'payment',
    method: 'upi',
    amount: '',
    paidAt: booking.today,
    reference: '',
  });
  const fmt = (v: string) => formatMoney(v, booking.currency);
  // A cancelled booking or no-show owes nothing unless you charge a fee (add it as an extra).
  const closedUnpaid = booking.status === 'cancelled' || booking.status === 'no_show';
  const tz = booking.property.timeZone;

  function openFor(kind: 'payment' | 'refund') {
    setForm({
      kind,
      method: 'upi',
      amount: kind === 'payment' && booking.balance.due !== '0.00' ? booking.balance.due : '',
      paidAt: booking.today,
      reference: '',
    });
    setErrors({});
    setMsg(undefined);
    setOpen(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMsg(undefined);
    try {
      await api(`/bookings/${booking.id}/payments`, {
        method: 'POST',
        body: { ...form, reference: form.reference },
      });
      setOpen(false);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) setErrors(err.fieldErrors);
      setMsg(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Remove this payment record? Use this only to fix a mistake.')) return;
    setBusy(true);
    setMsg(undefined);
    try {
      await api(`/bookings/${booking.id}/payments/${id}`, { method: 'DELETE' });
      router.refresh();
    } catch (err) {
      setMsg(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-muted-foreground">Received</dt>
          <dd className="font-medium tabular-nums">{fmt(booking.balance.paid)}</dd>
        </div>
        {closedUnpaid ? null : (
          <div>
            <dt className="text-muted-foreground">Due</dt>
            <dd className="font-medium tabular-nums">{fmt(booking.balance.due)}</dd>
          </div>
        )}
        {booking.balance.overpaid !== '0.00' ? (
          <div>
            <dt className="text-muted-foreground">Overpaid</dt>
            <dd className="font-medium tabular-nums text-warning">
              {fmt(booking.balance.overpaid)}
            </dd>
          </div>
        ) : null}
      </dl>
      {msg && !open ? <Alert variant="error">{msg}</Alert> : null}
      {booking.payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments recorded.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {booking.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
              <span className="font-medium tabular-nums">
                {p.kind === 'refund' ? '−' : ''}
                {fmt(p.amount)}
              </span>
              {p.kind === 'refund' ? <Badge variant="outline">Refund</Badge> : null}
              <span className="text-muted-foreground">
                {METHOD_LABELS[p.method] ?? p.method} · {formatDate(p.paidAt, tz)}
                {p.reference ? ` · ${p.reference}` : ''}
              </span>
              {canRemove ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => remove(p.id)}
                  aria-label={`Remove ${p.kind} of ${fmt(p.amount)}`}
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => openFor('payment')}>
            <PlusIcon aria-hidden="true" /> Record payment
          </Button>
          {booking.balance.paid !== '0.00' ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => openFor('refund')}>
              Record refund
            </Button>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={form.kind === 'refund' ? 'Record a refund' : 'Record a payment'}
        description="A record of money already received or returned. No card details are stored."
        className="max-w-md"
      >
        <form onSubmit={save} className="flex flex-col gap-4">
          {msg ? <Alert variant="error">{msg}</Alert> : null}
          <FormField id="pay-amount" label={`Amount (${booking.currency})`} error={errors.amount}>
            <Input
              id="pay-amount"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              required
              aria-invalid={errors.amount ? true : undefined}
            />
          </FormField>
          <FormField id="pay-method" label="Method">
            <Select
              id="pay-method"
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
            >
              {PAYMENT_METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="pay-date" label="Date" error={errors.paidAt}>
            <Input
              id="pay-date"
              type="date"
              value={form.paidAt}
              onChange={(e) => setForm({ ...form, paidAt: e.target.value })}
              required
            />
          </FormField>
          <FormField
            id="pay-ref"
            label="Reference (optional)"
            hint="UPI transaction ID, receipt number…"
            error={errors.reference}
          >
            <Input
              id="pay-ref"
              value={form.reference}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
              maxLength={100}
            />
          </FormField>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
