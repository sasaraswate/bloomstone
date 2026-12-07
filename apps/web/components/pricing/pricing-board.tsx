'use client';

import { ArrowDownIcon, ArrowUpIcon, HistoryIcon, LockIcon, PinIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  dateRange,
  dayLabel,
  HEAT_STEPS,
  heatLegend,
  heatStep,
  heatText,
  rupees,
  SOURCE_LABELS,
  WEEKDAYS,
  weekGrid,
  type ChangeAction,
  type PriceCalendar,
  type PriceDay,
  type Preview,
} from '@/lib/pricing';
import { cn } from '@/lib/utils';

type Metric = 'price' | 'recommended';
type ActionType = ChangeAction['type'];

const MIN_STAY_SOURCE = {
  manual: 'set by hand',
  rule: 'from a rule',
  gap_night: 'lowered to fill a gap',
  default: 'rate plan default',
} as const;

/**
 * 90-day price heatmap with selection, bulk changes (always previewed before they are
 * applied), and a per-night explanation. The server computes every number shown.
 */
export function PricingBoard({ data, canWrite }: { data: PriceCalendar; canWrite: boolean }) {
  const [metric, setMetric] = useState<Metric>('price');
  const [view, setView] = useState<'heatmap' | 'table'>('heatmap');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [focus, setFocus] = useState<string>(
    data.days.find((d) => !d.past)?.date ?? data.days[0]!.date,
  );
  const byDate = useMemo(() => new Map(data.days.map((d) => [d.date, d])), [data.days]);
  const weeks = useMemo(() => weekGrid(data.days), [data.days]);
  const { minRate, maxRate } = data.unit;
  const future = data.days.filter((d) => !d.past);

  function toggle(date: string, e: MouseEvent) {
    const day = byDate.get(date);
    setFocus(date);
    if (!canWrite || !day || day.past) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && anchor) {
        for (const d of dateRange(anchor, date)) if (!byDate.get(d)?.past) next.add(d);
      } else if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
    if (!e.shiftKey) setAnchor(date);
  }
  const selectWhere = (fn: (d: PriceDay) => boolean) =>
    setSelected(new Set(future.filter(fn).map((d) => d.date)));

  const focused = byDate.get(focus) ?? data.days[0]!;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle as="h2">
                {dayLabel(data.from)} – {dayLabel(data.days.at(-1)!.date)}
              </CardTitle>
              <CardDescription>
                Average {rupees(data.summary.averagePrice)} now · recommended{' '}
                {rupees(data.summary.averageRecommended)} · {data.summary.nightsDiffering} nights
                differ · {data.summary.overrides} manual overrides
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Segmented
                label="Colour by"
                value={metric}
                options={[
                  ['price', 'Current price'],
                  ['recommended', 'Recommended'],
                ]}
                onChange={(v) => setMetric(v as Metric)}
              />
              <Segmented
                label="View"
                value={view}
                options={[
                  ['heatmap', 'Heatmap'],
                  ['table', 'Table'],
                ]}
                onChange={(v) => setView(v as 'heatmap' | 'table')}
              />
            </div>
          </div>
          {canWrite ? (
            <div
              className="flex flex-wrap items-center gap-2 text-sm"
              role="group"
              aria-label="Select nights"
            >
              <span className="text-muted-foreground">
                {selected.size} selected. Click nights, shift-click for a range, or:
              </span>
              <Button size="sm" variant="outline" onClick={() => selectWhere(() => true)}>
                All
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => selectWhere((d) => d.weekday === 5 || d.weekday === 6)}
              >
                Fri + Sat
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => selectWhere((d) => d.weekday <= 4)}
              >
                Mon–Thu
              </Button>
              <Button size="sm" variant="outline" onClick={() => selectWhere((d) => d.differs)}>
                Differs from recommendation
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {view === 'heatmap' ? (
            <>
              <div role="grid" aria-label="Price calendar" className="flex flex-col gap-0.5">
                <div role="row" className="grid grid-cols-7 gap-0.5">
                  {WEEKDAYS.map((w) => (
                    <div
                      role="columnheader"
                      key={w}
                      className="pb-1 text-center text-xs font-medium text-muted-foreground"
                    >
                      {w}
                    </div>
                  ))}
                </div>
                {weeks.map((week, i) => (
                  <div role="row" key={i} className="grid grid-cols-7 gap-0.5">
                    {week.map((d, j) =>
                      d ? (
                        <Cell
                          key={d.date}
                          day={d}
                          metric={metric}
                          min={minRate}
                          max={maxRate}
                          selected={selected.has(d.date)}
                          focused={focus === d.date}
                          onClick={(e) => toggle(d.date, e)}
                          onHover={() => setFocus(d.date)}
                          first={d.date === data.days[0]!.date}
                        />
                      ) : (
                        <div role="gridcell" key={`e${j}`} aria-hidden="true" />
                      ),
                    )}
                  </div>
                ))}
              </div>
              <Legend min={minRate} max={maxRate} metric={metric} />
            </>
          ) : (
            <PriceTable days={data.days} />
          )}
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        {canWrite ? (
          <BulkPanel
            data={data}
            selected={[...selected].sort()}
            onDone={() => setSelected(new Set())}
          />
        ) : null}
        <DayDetail key={focused.date} day={focused} unitId={data.unit.id} />
      </div>
    </div>
  );
}

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          onClick={() => onChange(v)}
          className={cn(
            'rounded px-3 py-1 text-sm',
            v === value ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Cell({
  day,
  metric,
  min,
  max,
  selected,
  focused,
  onClick,
  onHover,
  first,
}: {
  first: boolean;
  day: PriceDay;
  metric: Metric;
  min: string;
  max: string;
  selected: boolean;
  focused: boolean;
  onClick: (e: MouseEvent) => void;
  onHover: () => void;
}) {
  const value = metric === 'price' ? day.price : day.recommended;
  const step = heatStep(value, min, max);
  const up = Number(day.recommended) > Number(day.price);
  const dayNum = Number(day.date.slice(8));
  const label = [
    dayLabel(day.date),
    `price ${rupees(day.price)}`,
    `recommended ${rupees(day.recommended)}`,
    `minimum stay ${day.minStay}`,
    day.override ? 'manual override' : '',
    day.held ? 'booked or blocked' : '',
    day.closed ? 'closed' : '',
    day.past ? 'past' : '',
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <div role="gridcell" aria-selected={selected} className="group relative">
      <button
        type="button"
        onClick={onClick}
        onFocus={onHover}
        aria-pressed={selected}
        className={cn(
          'relative flex h-16 w-full flex-col justify-between rounded-[4px] p-1 text-left text-[11px] leading-tight outline-none sm:h-[4.5rem] sm:p-1.5 sm:text-xs',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
          selected && 'ring-2 ring-foreground ring-offset-1',
          focused && !selected && 'ring-1 ring-foreground/60',
          day.past && 'opacity-40',
        )}
        style={{ backgroundColor: HEAT_STEPS[step], color: heatText(step) }}
      >
        {/* The full description is the button's name; the short visible text repeats it. */}
        <span className="sr-only">{label}</span>
        <span aria-hidden="true" className="flex items-center justify-between gap-1">
          <span className="font-medium">
            {dayNum === 1 || first
              ? new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' }).format(
                  new Date(`${day.date}T00:00:00Z`),
                ) + ' '
              : ''}
            {dayNum}
          </span>
          <span className="flex items-center gap-0.5">
            {day.override ? <PinIcon className="size-3" aria-hidden="true" /> : null}
            {day.closed ? <LockIcon className="size-3" aria-hidden="true" /> : null}
            {metric === 'price' && day.differs && !day.past ? (
              up ? (
                <ArrowUpIcon className="size-3" aria-hidden="true" />
              ) : (
                <ArrowDownIcon className="size-3" aria-hidden="true" />
              )
            ) : null}
          </span>
        </span>
        <span aria-hidden="true" className="font-semibold tabular-nums">
          {rupees(value)}
        </span>
        <span aria-hidden="true" className="flex items-center justify-between gap-1 opacity-90">
          <span>{day.minStay > 1 ? `${day.minStay}n min` : ''}</span>
          {day.held ? <span className="rounded-sm bg-black/70 px-1 text-white">Held</span> : null}
        </span>
      </button>
      <div
        role="tooltip"
        className={cn(
          'pointer-events-none absolute top-full z-30 mt-1 hidden w-60 rounded-md border bg-card p-2 text-xs text-foreground shadow-md group-hover:block',
          day.weekday >= 5 ? 'right-0' : 'left-0',
        )}
      >
        <span className="block font-medium">{dayLabel(day.date)}</span>
        <span className="block tabular-nums">
          Now {rupees(day.price)} · recommended {rupees(day.recommended)}
        </span>
        <span className="block text-muted-foreground">{day.explanation}</span>
      </div>
    </div>
  );
}

function Legend({ min, max, metric }: { min: string; max: string; metric: Metric }) {
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">
          {metric === 'price' ? 'Current price' : 'Recommended price'}
        </span>
        <div className="flex gap-0.5" aria-hidden="true">
          {heatLegend(min, max).map((b) => (
            <span
              key={b.step}
              className="h-3 w-8 rounded-[2px]"
              style={{ backgroundColor: HEAT_STEPS[b.step] }}
              title={`₹${b.from.toLocaleString('en-IN')} – ₹${b.to.toLocaleString('en-IN')}`}
            />
          ))}
        </div>
        <span>
          {rupees(min)} (unit minimum) → {rupees(max)} (unit maximum)
        </span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1">
          <PinIcon className="size-3" aria-hidden="true" /> manual override
        </span>
        <span className="inline-flex items-center gap-1">
          <ArrowUpIcon className="size-3" aria-hidden="true" />
          <ArrowDownIcon className="size-3" aria-hidden="true" /> recommendation is higher / lower
        </span>
        <span className="inline-flex items-center gap-1">
          <LockIcon className="size-3" aria-hidden="true" /> closed for sale
        </span>
        <span>Held = booked or blocked · 2n min = minimum stay</span>
      </div>
    </div>
  );
}

function PriceTable({ days }: { days: PriceDay[] }) {
  return (
    <div className="max-h-[36rem] overflow-auto rounded-md border">
      <table className="w-full text-sm">
        <caption className="sr-only">Prices and recommendations by night</caption>
        <thead className="sticky top-0 bg-muted text-left">
          <tr>
            <th className="p-2">Night</th>
            <th className="p-2 text-right">Price</th>
            <th className="p-2 text-right">Recommended</th>
            <th className="p-2 text-right">Min stay</th>
            <th className="p-2 text-right">Occupancy</th>
            <th className="p-2">How it was worked out</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date} className={cn('border-t', d.past && 'text-muted-foreground')}>
              <td className="whitespace-nowrap p-2">
                {dayLabel(d.date)}
                {d.held ? ' · held' : ''}
              </td>
              <td className="whitespace-nowrap p-2 text-right tabular-nums">
                {rupees(d.price)}
                {d.override ? ' (override)' : ''}
              </td>
              <td className="p-2 text-right tabular-nums">{rupees(d.recommended)}</td>
              <td className="p-2 text-right">{d.minStay}</td>
              <td className="p-2 text-right">
                {d.occupancyPercent === null ? '—' : `${d.occupancyPercent}%`}
              </td>
              <td className="p-2 text-xs">{d.explanation}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- bulk changes

function BulkPanel({
  data,
  selected,
  onDone,
}: {
  data: PriceCalendar;
  selected: string[];
  onDone: () => void;
}) {
  const router = useRouter();
  const assisted = data.unit.profile.mode === 'assisted';
  const [type, setType] = useState<ActionType>(assisted ? 'approve' : 'set_price');
  const [price, setPrice] = useState('');
  const [expiresAfter, setExpiresAfter] = useState('');
  const [reason, setReason] = useState('');
  const [minNights, setMinNights] = useState('');
  const [preview, setPreview] = useState<{ action: ChangeAction; result: Preview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string>();

  function action(): ChangeAction {
    switch (type) {
      case 'approve':
        return { type };
      case 'clear_override':
        return { type };
      case 'set_price':
        return {
          type,
          price: price.trim().replace(/[₹,\s]/g, ''),
          expiresAfter: expiresAfter || null,
          reason: reason.trim() || null,
        };
      case 'min_stay':
        return { type, minNights: minNights.trim() ? Number(minNights) : null };
    }
  }

  async function runPreview(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    setDone(undefined);
    const a = action();
    try {
      const result = await api<Preview>('/pricing/preview', {
        method: 'POST',
        body: { unitId: data.unit.id, dates: selected, action: a },
      });
      setPreview({ action: a, result });
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiClientError) setFieldErrors(err.fieldErrors);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ applied: number; skipped: number; unchanged: number }>(
        '/pricing/apply',
        {
          method: 'POST',
          body: {
            unitId: data.unit.id,
            dates: selected,
            action: preview.action,
            expected: preview.result.expected,
          },
        },
      );
      setPreview(null);
      setDone(
        `Applied to ${r.applied} night${r.applied === 1 ? '' : 's'}` +
          (r.skipped ? `, ${r.skipped} skipped` : '') +
          (r.unchanged ? `, ${r.unchanged} already up to date` : '') +
          '. The change is in the price history.',
      );
      onDone();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Change selected nights</CardTitle>
        <CardDescription>
          You will see every night&apos;s before and after first; nothing changes until you apply.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={runPreview} className="flex flex-col gap-3">
          <FormField id="bulk-action" label="Action">
            <Select
              id="bulk-action"
              value={type}
              onChange={(e) => setType(e.target.value as ActionType)}
            >
              <option value="approve" disabled={!assisted}>
                Approve recommendations{assisted ? '' : ' (assisted mode only)'}
              </option>
              <option value="set_price">Set a manual price (override)</option>
              <option value="clear_override">Remove manual overrides</option>
              <option value="min_stay">Set minimum stay</option>
            </Select>
          </FormField>
          {type === 'set_price' ? (
            <>
              <FormField
                id="bulk-price"
                label="Price per night (₹)"
                hint={`Between ${rupees(data.unit.minRate)} and ${rupees(data.unit.maxRate)}`}
                error={fieldErrors['action.price']}
              >
                <Input
                  id="bulk-price"
                  inputMode="decimal"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </FormField>
              <FormField
                id="bulk-expiry"
                label="Keep the override until (optional)"
                hint="Last night it applies; after that the night falls back to the base price"
                error={fieldErrors['action.expiresAfter']}
              >
                <Input
                  id="bulk-expiry"
                  type="date"
                  min={data.today}
                  value={expiresAfter}
                  onChange={(e) => setExpiresAfter(e.target.value)}
                />
              </FormField>
              <FormField id="bulk-reason" label="Reason (optional)">
                <Input
                  id="bulk-reason"
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </FormField>
            </>
          ) : null}
          {type === 'min_stay' ? (
            <FormField
              id="bulk-minstay"
              label="Minimum nights"
              hint="Leave empty to go back to the rules and the rate plan default"
            >
              <Input
                id="bulk-minstay"
                type="number"
                min={1}
                max={30}
                value={minNights}
                onChange={(e) => setMinNights(e.target.value)}
              />
            </FormField>
          ) : null}
          {error ? <Alert variant="error">{error}</Alert> : null}
          {done ? <Alert variant="success">{done}</Alert> : null}
          <Button type="submit" disabled={busy || selected.length === 0}>
            {busy
              ? 'Working…'
              : `Preview ${selected.length} night${selected.length === 1 ? '' : 's'}`}
          </Button>
        </form>
      </CardContent>
      <Dialog
        open={preview !== null}
        onOpenChange={(o) => !o && setPreview(null)}
        title="Preview changes"
        description={
          preview
            ? `${preview.result.changes} of ${preview.result.rows.length} nights will change.`
            : undefined
        }
      >
        {preview ? (
          <div className="flex flex-col gap-3">
            <div className="max-h-[50vh] overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left">
                  <tr>
                    <th className="p-2">Night</th>
                    <th className="p-2 text-right">Before</th>
                    <th className="p-2 text-right">After</th>
                    <th className="p-2">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.result.rows.map((r) => (
                    <tr key={r.date} className="border-t align-top">
                      <td className="whitespace-nowrap p-2">{dayLabel(r.date)}</td>
                      <td className="whitespace-nowrap p-2 text-right tabular-nums">
                        {rupees(r.before.price)}
                        <span className="block text-xs text-muted-foreground">
                          min {r.before.minStay}
                        </span>
                      </td>
                      <td className="whitespace-nowrap p-2 text-right font-medium tabular-nums">
                        {rupees(r.after.price)}
                        <span className="block text-xs font-normal text-muted-foreground">
                          min {r.after.minStay}
                        </span>
                      </td>
                      <td className="p-2">
                        <Badge
                          variant={
                            r.status === 'change'
                              ? 'primary'
                              : r.status === 'skipped'
                                ? 'warning'
                                : 'outline'
                          }
                        >
                          {r.status === 'change'
                            ? 'Will change'
                            : r.status === 'skipped'
                              ? 'Skipped'
                              : 'No change'}
                        </Badge>
                        {r.note ? (
                          <span className="block text-xs text-muted-foreground">{r.note}</span>
                        ) : null}
                        {preview.action.type === 'approve' && r.status === 'change' ? (
                          <span className="block text-xs text-muted-foreground">
                            {r.explanation}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPreview(null)}>
                Cancel
              </Button>
              <Button onClick={apply} disabled={busy || preview.result.changes === 0}>
                {busy
                  ? 'Applying…'
                  : `Apply ${preview.result.changes} change${preview.result.changes === 1 ? '' : 's'}`}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </Card>
  );
}

// ---------------------------------------------------------------- one night

interface HistoryItem {
  id: string;
  action: string;
  previousPrice: string | null;
  resultPrice: string;
  explanation: string;
  createdAt: string;
  actorName: string | null;
}

const HISTORY_LABELS: Record<string, string> = {
  approved: 'Recommendation approved',
  overridden: 'Manual change',
  override_expired: 'Override expired',
  recommended: 'Recommended',
  published: 'Published',
};

function DayDetail({ day, unitId }: { day: PriceDay; unitId: string }) {
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState<string>();

  async function loadHistory() {
    try {
      const r = await api<{ items: HistoryItem[] }>(
        `/pricing/history?unitId=${unitId}&date=${day.date}`,
      );
      setHistory(r.items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <Card aria-live="polite">
      <CardHeader>
        <CardTitle as="h2">{dayLabel(day.date)}</CardTitle>
        <CardDescription>
          {SOURCE_LABELS[day.source]}
          {day.held ? ' · booked or blocked' : ''}
          {day.closed ? ' · closed for sale' : ''}
          {day.past ? ' · past night' : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <dl className="grid grid-cols-2 gap-2">
          <div>
            <dt className="text-xs text-muted-foreground">Price now</dt>
            <dd className="text-lg font-semibold tabular-nums">{rupees(day.price)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Recommended</dt>
            <dd className="text-lg font-semibold tabular-nums">{rupees(day.recommended)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Minimum stay</dt>
            <dd>
              {day.minStay} night{day.minStay === 1 ? '' : 's'} (
              {MIN_STAY_SOURCE[day.minStaySource]})
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Occupancy (property)</dt>
            <dd>
              {day.occupancyPercent === null
                ? 'unknown'
                : `${day.occupancyPercent}% · ${day.unitsLeft} of ${day.unitsTotal} free`}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-xs text-muted-foreground">
              Competitor rates (entered or imported)
            </dt>
            <dd>
              {day.competitor
                ? `median ${rupees(day.competitor.median)} from ${day.competitor.samples} listing${
                    day.competitor.samples === 1 ? '' : 's'
                  }, newest captured ${day.competitor.ageDays} day${day.competitor.ageDays === 1 ? '' : 's'} ago${
                    day.competitor.staleSamples
                      ? ` (${day.competitor.staleSamples} stale, ignored by rules)`
                      : ''
                  }`
                : 'none for this night'}
            </dd>
          </div>
        </dl>
        {day.override ? (
          <Alert>
            Manual override {rupees(day.override.price)}
            {day.override.expiresAt
              ? ` until ${new Date(day.override.expiresAt).toLocaleString('en-IN')}`
              : ' with no end date'}
            {day.override.reason ? ` (${day.override.reason})` : ''}. Approving recommendations
            leaves it alone.
          </Alert>
        ) : null}
        {day.overrideExpired ? (
          <p className="text-xs text-muted-foreground">
            An earlier manual override has expired, so the base price applies.
          </p>
        ) : null}
        <div>
          <h3 className="text-xs font-medium text-muted-foreground">
            How the recommendation was worked out
          </h3>
          <p className="mt-1">{day.explanation}</p>
          {day.bounded ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Held at the unit&apos;s {day.bounded === 'min' ? 'minimum' : 'maximum'} price.
            </p>
          ) : null}
        </div>
        {day.skipped.length ? (
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">
              {day.skipped.length} rule{day.skipped.length === 1 ? '' : 's'} not used for this night
            </summary>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {day.skipped.map((s) => (
                <li key={s.ruleId}>
                  {s.name}: {s.reason}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <div>
          <Button size="sm" variant="outline" onClick={loadHistory}>
            <HistoryIcon aria-hidden="true" /> Price history
          </Button>
          {error ? <p className="mt-2 text-xs text-destructive">{error}</p> : null}
          {history ? (
            history.length ? (
              <ol className="mt-2 flex flex-col gap-2">
                {history.map((h) => (
                  <li key={h.id} className="rounded-md border p-2 text-xs">
                    <span className="font-medium">{HISTORY_LABELS[h.action] ?? h.action}</span>:{' '}
                    {h.previousPrice ? `${rupees(h.previousPrice)} → ` : ''}
                    {rupees(h.resultPrice)}
                    <span className="block text-muted-foreground">
                      {new Date(h.createdAt).toLocaleString('en-IN')}
                      {h.actorName ? ` · ${h.actorName}` : ' · system'}
                    </span>
                    <span className="block">{h.explanation}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                No changes recorded for this night yet.
              </p>
            )
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
