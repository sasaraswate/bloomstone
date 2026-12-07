'use client';

import { ExternalLinkIcon, PencilIcon, PlusIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  ageLabel,
  capturedLabel,
  PROPERTY_TYPES,
  type Competitor,
  type CompetitorList,
  type CompetitorRate,
} from '@/lib/market';
import { dayLabel, rupees } from '@/lib/pricing';

const STATUSES = [
  ['all', 'All'],
  ['active', 'In use'],
  ['inactive', 'Switched off'],
] as const;

export function CompetitorsManager({
  list,
  status,
  canWrite,
}: {
  list: CompetitorList;
  status: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Competitor | 'new' | null>(null);
  const [adding, setAdding] = useState<Competitor | null>(null);
  const [viewing, setViewing] = useState<Competitor | null>(null);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  const done = (msg: string) => {
    setEditing(null);
    setAdding(null);
    setNotice(msg);
    router.refresh();
  };

  async function toggle(c: Competitor) {
    setError(undefined);
    try {
      await api(`/market/competitors/${c.id}`, {
        method: 'PATCH',
        body: { isActive: !c.isActive },
      });
      done(c.isActive ? `Switched off “${c.name}”.` : `Switched on “${c.name}”.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle as="h2">Competitor listings</CardTitle>
          <CardDescription>
            Rates captured more than {list.staleAfterDays} days ago are marked stale. Switched-off
            listings keep their rates but are left out of comparisons and pricing rules.
          </CardDescription>
        </div>
        {canWrite ? (
          <Button onClick={() => setEditing('new')}>
            <PlusIcon aria-hidden="true" /> Add competitor
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <nav aria-label="Filter listings" className="flex gap-1">
          {STATUSES.map(([v, label]) => (
            <Button key={v} asChild size="sm" variant={status === v ? 'secondary' : 'ghost'}>
              <Link
                href={`/pricing/competitors?status=${v}`}
                aria-current={status === v ? 'page' : undefined}
              >
                {label}
              </Link>
            </Button>
          ))}
        </nav>
        {notice ? <Alert variant="success">{notice}</Alert> : null}
        {error ? <Alert variant="error">{error}</Alert> : null}
        {list.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No competitor listings yet. Add one, or import a CSV of rates below.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Competitor listings</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Listing
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Location
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Type
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    Upcoming rates
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Last captured
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((c) => (
                  <tr key={c.id} className="border-t align-top">
                    <td className="py-2 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5 font-medium">
                        {c.name}
                        {c.isActive ? null : <Badge variant="outline">Switched off</Badge>}
                        {c.publicUrl ? (
                          <a
                            href={c.publicUrl}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="text-muted-foreground hover:text-foreground"
                            aria-label={`Open the public page of ${c.name} (new tab)`}
                          >
                            <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                      {c.notes ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">{c.notes}</p>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3">
                      {[c.locality, c.city].filter(Boolean).join(', ') || '—'}
                      {c.city && !list.propertyCities.includes(c.city) ? (
                        <p className="text-xs text-muted-foreground">
                          None of your properties here
                        </p>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3">
                      {[
                        c.propertyType,
                        c.bedrooms === null
                          ? null
                          : c.bedrooms === 0
                            ? 'studio'
                            : `${c.bedrooms} BR`,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {c.upcomingRates}
                      <span className="text-muted-foreground"> / {c.rates}</span>
                    </td>
                    <td className="py-2 pr-3">
                      {c.lastCapturedAt ? (
                        <>
                          <span className="whitespace-nowrap">
                            {capturedLabel(c.lastCapturedAt)}
                          </span>
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            {ageLabel(c.lastCapturedAgeDays)}
                            {c.stale ? <Badge variant="warning">Stale</Badge> : null}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">No rates yet</span>
                      )}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setViewing(c)}>
                          Rates<span className="sr-only"> of {c.name}</span>
                        </Button>
                        {canWrite ? (
                          <>
                            <Button size="sm" variant="outline" onClick={() => setAdding(c)}>
                              Add rates<span className="sr-only"> for {c.name}</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditing(c)}
                              aria-label={`Edit ${c.name}`}
                            >
                              <PencilIcon aria-hidden="true" />
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => toggle(c)}>
                              {c.isActive ? 'Switch off' : 'Switch on'}
                              <span className="sr-only"> {c.name}</span>
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {editing ? (
        <CompetitorDialog
          competitor={editing === 'new' ? undefined : editing}
          cities={list.propertyCities}
          onClose={() => setEditing(null)}
          onSaved={done}
        />
      ) : null}
      {adding ? (
        <RatesDialog
          competitor={adding}
          today={list.today}
          onClose={() => setAdding(null)}
          onSaved={done}
        />
      ) : null}
      {viewing ? <RatesList competitor={viewing} onClose={() => setViewing(null)} /> : null}
    </Card>
  );
}

function CompetitorDialog({
  competitor: c,
  cities,
  onClose,
  onSaved,
}: {
  competitor?: Competitor;
  cities: string[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [d, setD] = useState({
    name: c?.name ?? '',
    city: c?.city ?? cities[0] ?? '',
    locality: c?.locality ?? '',
    publicUrl: c?.publicUrl ?? '',
    propertyType: c?.propertyType ?? '',
    bedrooms: c?.bedrooms === null || c?.bedrooms === undefined ? '' : String(c.bedrooms),
    latitude: c?.latitude ?? '',
    longitude: c?.longitude ?? '',
    notes: c?.notes ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof d) => (v: string) => setD((p) => ({ ...p, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(undefined);
    const body = {
      name: d.name,
      city: d.city,
      locality: d.locality,
      publicUrl: d.publicUrl,
      propertyType: d.propertyType || null,
      bedrooms: d.bedrooms === '' ? null : Number(d.bedrooms),
      latitude: d.latitude.trim() || null,
      longitude: d.longitude.trim() || null,
      notes: d.notes,
    };
    try {
      if (c) await api(`/market/competitors/${c.id}`, { method: 'PATCH', body });
      else await api('/market/competitors', { method: 'POST', body });
      onSaved(c ? `Saved “${d.name}”.` : `Added “${d.name}”.`);
    } catch (e2) {
      setError(errorMessage(e2));
      if (e2 instanceof ApiClientError) setErrors(e2.fieldErrors);
    } finally {
      setBusy(false);
    }
  }

  const text = (k: keyof typeof d, label: string, hint?: string, extra?: object) => (
    <FormField id={`comp-${k}`} label={label} hint={hint} error={errors[k]}>
      <Input
        id={`comp-${k}`}
        value={d[k]}
        onChange={(e) => set(k)(e.target.value)}
        aria-invalid={Boolean(errors[k])}
        {...extra}
      />
    </FormField>
  );

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={c ? `Edit ${c.name}` : 'Add competitor'}
      description="A listing you compare your prices against. Only details you can see publicly or were given."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          {text('name', 'Name', undefined, { required: true, maxLength: 120 })}
          {text('city', 'City', 'Compared with your properties in the same city.', {
            required: true,
            maxLength: 80,
            list: 'comp-cities',
          })}
          <datalist id="comp-cities">
            {cities.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
          {text('locality', 'Area or locality', undefined, { maxLength: 120 })}
          {text('publicUrl', 'Public page (optional)', 'For your reference only; never fetched.', {
            type: 'url',
            maxLength: 500,
            placeholder: 'https://',
          })}
          <FormField id="comp-propertyType" label="Property type" error={errors.propertyType}>
            <Select
              id="comp-propertyType"
              value={d.propertyType}
              onChange={(e) => set('propertyType')(e.target.value)}
            >
              <option value="">Not set</option>
              {PROPERTY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t[0]!.toUpperCase() + t.slice(1)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="comp-bedrooms"
            label="Bedrooms"
            hint="0 for a studio"
            error={errors.bedrooms}
          >
            <Input
              id="comp-bedrooms"
              type="number"
              min={0}
              max={20}
              value={d.bedrooms}
              onChange={(e) => set('bedrooms')(e.target.value)}
            />
          </FormField>
          {text('latitude', 'Latitude (optional)', undefined, { inputMode: 'decimal' })}
          {text('longitude', 'Longitude (optional)', undefined, { inputMode: 'decimal' })}
        </div>
        <FormField id="comp-notes" label="Notes" error={errors.notes}>
          <Textarea
            id="comp-notes"
            maxLength={1000}
            value={d.notes}
            onChange={(e) => set('notes')(e.target.value)}
          />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : c ? 'Save' : 'Add competitor'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const nowLocal = () => {
  const n = new Date();
  n.setMinutes(n.getMinutes() - n.getTimezoneOffset());
  return n.toISOString().slice(0, 16);
};

function RatesDialog({
  competitor: c,
  today,
  onClose,
  onSaved,
}: {
  competitor: Competitor;
  today: string;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [d, setD] = useState({
    from: today,
    to: '',
    nightlyRate: '',
    currency: 'INR',
    minStay: '',
    capturedAt: nowLocal(),
    source: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof d) => (v: string) => setD((p) => ({ ...p, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      const r = await api<{ created: number; duplicates: number }>(
        `/market/competitors/${c.id}/rates`,
        {
          method: 'POST',
          body: {
            from: d.from,
            to: d.to || undefined,
            nightlyRate: d.nightlyRate,
            currency: d.currency,
            minStay: d.minStay ? Number(d.minStay) : null,
            capturedAt: d.capturedAt ? new Date(d.capturedAt).toISOString() : undefined,
            source: d.source,
          },
        },
      );
      onSaved(
        `Added ${r.created} rate${r.created === 1 ? '' : 's'} for “${c.name}”${
          r.duplicates ? ` (${r.duplicates} already saved)` : ''
        }.`,
      );
    } catch (e2) {
      setError(errorMessage(e2));
      if (e2 instanceof ApiClientError) setErrors(e2.fieldErrors);
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof typeof d, label: string, hint?: string, extra?: object) => (
    <FormField id={`rate-${k}`} label={label} hint={hint} error={errors[k]}>
      <Input
        id={`rate-${k}`}
        value={d[k]}
        onChange={(e) => set(k)(e.target.value)}
        aria-invalid={Boolean(errors[k])}
        {...extra}
      />
    </FormField>
  );

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Add rates for ${c.name}`}
      description="The same nightly rate for one night or a range of nights (up to 62)."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          {field('from', 'First night', undefined, { type: 'date', required: true })}
          {field('to', 'Last night (optional)', 'Leave empty for one night.', {
            type: 'date',
            min: d.from,
          })}
          {field('nightlyRate', 'Nightly rate', undefined, {
            required: true,
            inputMode: 'decimal',
            placeholder: '4500',
          })}
          {field('currency', 'Currency', 'Only rates in your property currency are compared.', {
            required: true,
            maxLength: 3,
          })}
          {field('minStay', 'Minimum stay (optional)', undefined, {
            type: 'number',
            min: 1,
            max: 30,
          })}
          {field('capturedAt', 'Seen on', 'When you saw this rate.', {
            type: 'datetime-local',
            required: true,
            max: nowLocal(),
          })}
        </div>
        {field(
          'source',
          'Source',
          'Where the rate came from, e.g. “Phoned the owner” or “Airbnb listing, checked by hand”.',
          {
            required: true,
            maxLength: 120,
          },
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Add rates'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RatesList({ competitor: c, onClose }: { competitor: Competitor; onClose: () => void }) {
  const [data, setData] = useState<{ rates: CompetitorRate[]; staleAfterDays: number }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    api<{ rates: CompetitorRate[]; staleAfterDays: number }>(`/market/competitors/${c.id}`)
      .then((r) => live && setData(r))
      .catch((e: unknown) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [c.id]);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Rates for ${c.name}`}
      description="Last 30 nights and upcoming nights, newest capture first. Older captures of the same night are history."
    >
      {error ? <Alert variant="error">{error}</Alert> : null}
      {!data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.rates.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rates in this period.</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Rates for {c.name}</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              {['Night', 'Rate', 'Min stay', 'Captured', 'Source'].map((h) => (
                <th key={h} scope="col" className="py-1.5 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rates.map((r) => (
              <tr key={r.id} className={`border-t ${r.latest ? '' : 'text-muted-foreground'}`}>
                <td className="py-1.5 pr-3 whitespace-nowrap">
                  {dayLabel(r.stayDate)}
                  {r.latest ? null : <span className="text-xs"> (older capture)</span>}
                </td>
                <td className="py-1.5 pr-3 tabular-nums">
                  {r.currency === 'INR' ? rupees(r.nightlyRate) : `${r.currency} ${r.nightlyRate}`}
                </td>
                <td className="py-1.5 pr-3 tabular-nums">{r.minStay ?? '—'}</td>
                <td className="py-1.5 pr-3">
                  <span className="whitespace-nowrap">{capturedLabel(r.capturedAt)}</span>{' '}
                  {r.stale ? <Badge variant="warning">Stale</Badge> : null}
                </td>
                <td className="py-1.5 pr-3">{r.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}
