'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { rupees, type PriceCalendar, type PricingMode } from '@/lib/pricing';

const MODES: { mode: PricingMode; title: string; text: string }[] = [
  {
    mode: 'manual',
    title: 'Manual',
    text: 'Your prices stay as they are. Recommendations are shown for reference only.',
  },
  {
    mode: 'assisted',
    title: 'Assisted',
    text: 'Review recommendations and approve the nights you want; nothing changes until you do.',
  },
  {
    mode: 'automated',
    title: 'Automated (not available)',
    text: 'Needs a connected channel that accepts authorised rate updates. None is connected.',
  },
];

/** Pricing mode, rounding and competitor-rate switch for one unit. */
export function ProfileSettings({
  unit,
  canWrite,
}: {
  unit: PriceCalendar['unit'];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState(unit.profile.mode);
  const [rounding, setRounding] = useState(String(Number(unit.profile.roundingIncrement)));
  const [competitor, setCompetitor] = useState(unit.profile.useCompetitorRates);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();

  const dirty =
    mode !== unit.profile.mode ||
    Number(rounding) !== Number(unit.profile.roundingIncrement) ||
    competitor !== unit.profile.useCompetitorRates;

  async function save() {
    setBusy(true);
    setMsg(undefined);
    try {
      await api(`/pricing/profiles/${unit.id}`, {
        method: 'PATCH',
        body: { mode, roundingIncrement: rounding.trim(), useCompetitorRates: competitor },
      });
      setMsg({ ok: true, text: 'Pricing settings saved.' });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">
          {unit.code} · {unit.name}
        </CardTitle>
        <CardDescription>
          {unit.propertyName}, {unit.city}. Base {rupees(unit.baseRate)}, minimum{' '}
          {rupees(unit.minRate)}, maximum {rupees(unit.maxRate)} (edit these on the unit).
          Recommendations never go outside the minimum and maximum.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <fieldset className="grid gap-2 md:grid-cols-3" disabled={!canWrite || busy}>
          <legend className="mb-2 text-sm font-medium">Pricing mode</legend>
          {MODES.map((m) => (
            <label
              key={m.mode}
              className="flex cursor-pointer gap-2 rounded-md border p-3 text-sm has-[:checked]:border-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70"
            >
              <input
                type="radio"
                name={`mode-${unit.id}`}
                value={m.mode}
                checked={mode === m.mode}
                disabled={m.mode === 'automated'}
                onChange={() => setMode(m.mode)}
                className="mt-1"
              />
              <span>
                <span className="font-medium">{m.title}</span>
                <span className="block text-muted-foreground">{m.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-[16rem_1fr] sm:items-end">
          <FormField
            id={`rounding-${unit.id}`}
            label="Round recommendations to (₹)"
            hint="e.g. 50 gives ₹4,750"
          >
            <Input
              id={`rounding-${unit.id}`}
              inputMode="decimal"
              value={rounding}
              onChange={(e) => setRounding(e.target.value)}
              disabled={!canWrite || busy}
            />
          </FormField>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={competitor}
              onChange={(e) => setCompetitor(e.target.checked)}
              disabled={!canWrite || busy}
              className="mt-1"
            />
            <span>
              <span className="font-medium">Use imported competitor rates</span>
              <span className="block text-muted-foreground">
                Lets competitor rules compare against rates you imported for {unit.city}.
              </span>
            </span>
          </label>
        </div>
        {msg ? <Alert variant={msg.ok ? 'success' : 'error'}>{msg.text}</Alert> : null}
        {canWrite ? (
          <div>
            <Button onClick={save} disabled={!dirty || busy}>
              {busy ? 'Saving…' : 'Save settings'}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Only owners, admins and managers can change pricing.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
