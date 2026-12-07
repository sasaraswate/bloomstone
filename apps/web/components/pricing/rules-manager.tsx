'use client';

import { PencilIcon, PlusIcon, SparklesIcon, Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  describeRule,
  RULE_TYPE_LABELS,
  RULE_TYPES,
  scopeLabel,
  WEEKDAYS,
  type PricingRule,
  type PricingUnit,
  type RuleType,
} from '@/lib/pricing';

type Option = { id: string; name: string };

interface Draft {
  name: string;
  ruleType: RuleType;
  scope: 'tenant' | 'property' | 'unit';
  propertyId: string;
  unitId: string;
  priority: string;
  adjustmentType: 'percent' | 'fixed' | 'set_price';
  adjustmentValue: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  weekdays: number[];
  from: string;
  to: string;
  minPercent: string;
  maxPercent: string;
  minDays: string;
  maxDays: string;
  weightPercent: string;
  offsetPercent: string;
  maxAgeDays: string;
  minSamples: string;
  minNights: string;
  maxGapNights: string;
}

const RESTRICTIONS: RuleType[] = ['min_stay', 'gap_night'];
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));

function draftOf(r?: PricingRule): Draft {
  const c = (r?.conditions ?? {}) as Record<string, unknown>;
  return {
    name: r?.name ?? '',
    ruleType: r?.ruleType ?? 'weekday_weekend',
    scope: r?.scope ?? 'tenant',
    propertyId: r?.propertyId ?? '',
    unitId: r?.unitId ?? '',
    priority: String(r?.priority ?? 100),
    adjustmentType: r && r.adjustmentType !== 'restriction' ? r.adjustmentType : 'percent',
    adjustmentValue: r?.adjustmentValue ?? '',
    startDate: r?.startDate ?? '',
    endDate: r?.endDate ?? '',
    isActive: r?.isActive ?? true,
    weekdays: Array.isArray(c.weekdays) ? (c.weekdays as number[]) : [],
    from: str(c.from),
    to: str(c.to),
    minPercent: str(c.minPercent),
    maxPercent: str(c.maxPercent),
    minDays: str(c.minDays),
    maxDays: str(c.maxDays),
    weightPercent: str(c.weightPercent ?? 50),
    offsetPercent: str(c.offsetPercent ?? 0),
    maxAgeDays: str(c.maxAgeDays ?? 7),
    minSamples: str(c.minSamples ?? 1),
    minNights: str(c.minNights),
    maxGapNights: str(c.maxGapNights),
  };
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

function bodyOf(d: Draft) {
  const restriction = RESTRICTIONS.includes(d.ruleType);
  const conditions: Record<string, unknown> = {};
  switch (d.ruleType) {
    case 'weekday_weekend':
      conditions.weekdays = d.weekdays;
      break;
    case 'season':
      conditions.from = d.from.trim();
      conditions.to = d.to.trim();
      break;
    case 'occupancy':
      conditions.minPercent = num(d.minPercent);
      conditions.maxPercent = num(d.maxPercent);
      break;
    case 'lead_time':
      conditions.minDays = num(d.minDays);
      conditions.maxDays = num(d.maxDays);
      break;
    case 'competitor':
      conditions.weightPercent = num(d.weightPercent);
      conditions.offsetPercent = num(d.offsetPercent);
      conditions.maxAgeDays = num(d.maxAgeDays);
      conditions.minSamples = num(d.minSamples);
      break;
    case 'min_stay':
      conditions.minNights = num(d.minNights);
      if (d.weekdays.length) conditions.weekdays = d.weekdays;
      break;
    case 'gap_night':
      conditions.maxGapNights = num(d.maxGapNights);
      break;
  }
  return {
    name: d.name,
    ruleType: d.ruleType,
    scope: d.scope,
    propertyId: d.scope === 'property' ? d.propertyId || null : null,
    unitId: d.scope === 'unit' ? d.unitId || null : null,
    priority: Number(d.priority || 100),
    adjustmentType: restriction
      ? 'restriction'
      : d.ruleType === 'competitor'
        ? 'percent'
        : d.adjustmentType,
    adjustmentValue: restriction ? null : d.adjustmentValue.trim().replace(/[₹,%\s]/g, ''),
    conditions,
    startDate: d.startDate || null,
    endDate: d.endDate || null,
    isActive: d.isActive,
  };
}

export function RulesManager({
  rules,
  properties,
  units,
  canWrite,
}: {
  rules: PricingRule[];
  properties: Option[];
  units: PricingUnit[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<PricingRule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PricingRule | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  async function loadDemo() {
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await api<{
        rulesCreated: number;
        competitorsCreated: number;
        ratesCreated: number;
        profilesUpdated: number;
      }>('/pricing/sample', { method: 'POST' });
      setMsg({
        ok: true,
        text: `Demo pricing loaded: ${r.rulesCreated} rules, ${r.competitorsCreated} fictional competitor listings with ${r.ratesCreated} example rates, ${r.profilesUpdated} demo units switched to assisted mode. All of it is ordinary data you can edit or delete.`,
      });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/pricing/rules/${deleting.id}/delete`, { method: 'POST' });
      setMsg({ ok: true, text: `Deleted “${deleting.name}”.` });
      setDeleting(null);
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const grouped = RULE_TYPES.map((t) => [t, rules.filter((r) => r.ruleType === t)] as const).filter(
    ([, list]) => list.length,
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle as="h2">Rules</CardTitle>
            <CardDescription>
              {rules.length} rule{rules.length === 1 ? '' : 's'}. Higher priority wins within a
              category; on a tie, a unit rule beats a property rule beats an all-properties rule.
            </CardDescription>
          </div>
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={loadDemo} disabled={busy}>
                <SparklesIcon aria-hidden="true" /> Load demo rules
              </Button>
              <Button onClick={() => setEditing('new')}>
                <PlusIcon aria-hidden="true" /> New rule
              </Button>
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {msg ? <Alert variant={msg.ok ? 'success' : 'error'}>{msg.text}</Alert> : null}
        {rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rules yet, so recommendations equal the base price. Add a rule or load the demo rules
            to see how they work.
          </p>
        ) : null}
        {grouped.map(([type, list]) => (
          <section key={type} aria-labelledby={`rt-${type}`}>
            <h3 id={`rt-${type}`} className="mb-2 text-sm font-semibold">
              {RULE_TYPE_LABELS[type]}
            </h3>
            <ul className="divide-y rounded-md border">
              {list.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {r.name} {!r.isActive ? <Badge variant="outline">Paused</Badge> : null}
                    </p>
                    <p className="text-muted-foreground">
                      {describeRule(r)} · {scopeLabel(r)} · priority {r.priority}
                    </p>
                  </div>
                  {canWrite ? (
                    <div className="flex gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Edit ${r.name}`}
                        onClick={() => setEditing(r)}
                      >
                        <PencilIcon aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${r.name}`}
                        onClick={() => setDeleting(r)}
                      >
                        <Trash2Icon aria-hidden="true" />
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardContent>
      {editing ? (
        <RuleDialog
          rule={editing === 'new' ? undefined : editing}
          properties={properties}
          units={units}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            setMsg({ ok: true, text });
            router.refresh();
          }}
        />
      ) : null}
      <Dialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this rule?"
        description="Recommendations stop using it straight away. Prices already applied stay as they are, and the price history keeps a copy of the rule."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            Delete “{deleting?.name}”
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}

function RuleDialog({
  rule,
  properties,
  units,
  onClose,
  onSaved,
}: {
  rule?: PricingRule;
  properties: Option[];
  units: PricingUnit[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [d, setD] = useState<Draft>(() => draftOf(rule));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set =
    <K extends keyof Draft>(k: K) =>
    (v: Draft[K]) =>
      setD((p) => ({ ...p, [k]: v }));
  const restriction = RESTRICTIONS.includes(d.ruleType);
  const err = (p: string) => errors[p];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      const body = bodyOf(d);
      if (rule) await api(`/pricing/rules/${rule.id}`, { method: 'PATCH', body });
      else await api('/pricing/rules', { method: 'POST', body });
      onSaved(rule ? `Saved “${d.name}”.` : `Added “${d.name}”.`);
    } catch (e2) {
      setError(errorMessage(e2));
      if (e2 instanceof ApiClientError) setErrors(e2.fieldErrors);
    } finally {
      setBusy(false);
    }
  }

  const weekdayPicker = (label: string) => (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {WEEKDAYS.map((w, i) => (
          <label key={w} className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={d.weekdays.includes(i + 1)}
              onChange={(e) =>
                set('weekdays')(
                  e.target.checked
                    ? [...d.weekdays, i + 1].sort()
                    : d.weekdays.filter((x) => x !== i + 1),
                )
              }
            />
            {w}
          </label>
        ))}
      </div>
      {err('conditions.weekdays') ? (
        <p className="text-xs text-destructive">{err('conditions.weekdays')}</p>
      ) : null}
    </fieldset>
  );

  const field = (id: keyof Draft, label: string, path: string, hint?: string, type = 'text') => (
    <FormField id={`rule-${id}`} label={label} hint={hint} error={err(path)}>
      <Input
        id={`rule-${id}`}
        type={type}
        inputMode={type === 'text' ? 'decimal' : undefined}
        value={d[id] as string}
        onChange={(e) => set(id)(e.target.value as never)}
        aria-invalid={Boolean(err(path))}
      />
    </FormField>
  );

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={rule ? `Edit rule` : 'New pricing rule'}
      description="Rules are evaluated per night; nothing changes until a price is applied."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="rule-name" label="Name" error={err('name')}>
            <Input
              id="rule-name"
              required
              maxLength={80}
              value={d.name}
              onChange={(e) => set('name')(e.target.value)}
            />
          </FormField>
          <FormField id="rule-type" label="Type" error={err('ruleType')}>
            <Select
              id="rule-type"
              value={d.ruleType}
              onChange={(e) => set('ruleType')(e.target.value as RuleType)}
              disabled={Boolean(rule)}
            >
              {RULE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {RULE_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="rule-scope" label="Applies to" error={err('scope')}>
            <Select
              id="rule-scope"
              value={d.scope}
              onChange={(e) => set('scope')(e.target.value as Draft['scope'])}
            >
              <option value="tenant">All properties</option>
              <option value="property">One property</option>
              <option value="unit">One unit</option>
            </Select>
          </FormField>
          {d.scope === 'property' ? (
            <FormField id="rule-property" label="Property" error={err('propertyId')}>
              <Select
                id="rule-property"
                value={d.propertyId}
                onChange={(e) => set('propertyId')(e.target.value)}
              >
                <option value="">Choose…</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : d.scope === 'unit' ? (
            <FormField id="rule-unit" label="Unit" error={err('unitId')}>
              <Select
                id="rule-unit"
                value={d.unitId}
                onChange={(e) => set('unitId')(e.target.value)}
              >
                <option value="">Choose…</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} · {u.propertyName}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : (
            <div />
          )}
        </div>

        <div className="grid gap-4 rounded-md border p-3 sm:grid-cols-2">
          {d.ruleType === 'weekday_weekend' ? (
            <div className="sm:col-span-2">{weekdayPicker('Nights starting on')}</div>
          ) : null}
          {d.ruleType === 'season' ? (
            <>
              {field('from', 'From (MM-DD)', 'conditions.from', 'e.g. 12-15')}
              {field('to', 'To (MM-DD)', 'conditions.to', 'e.g. 01-05 (can cross the new year)')}
            </>
          ) : null}
          {d.ruleType === 'occupancy' ? (
            <>
              {field(
                'minPercent',
                'From occupancy %',
                'conditions.minPercent',
                'Share of the property’s units held that night',
              )}
              {field('maxPercent', 'To occupancy %', 'conditions.maxPercent')}
            </>
          ) : null}
          {d.ruleType === 'lead_time' ? (
            <>
              {field(
                'minDays',
                'At least … days ahead',
                'conditions.minDays',
                'Leave empty for no lower limit',
              )}
              {field(
                'maxDays',
                'At most … days ahead',
                'conditions.maxDays',
                'Leave empty for no upper limit',
              )}
            </>
          ) : null}
          {d.ruleType === 'competitor' ? (
            <>
              {field(
                'weightPercent',
                'Move this % of the way to the median',
                'conditions.weightPercent',
              )}
              {field(
                'offsetPercent',
                'Aim above (+) or below (−) the median by %',
                'conditions.offsetPercent',
              )}
              {field('maxAgeDays', 'Ignore rates older than (days)', 'conditions.maxAgeDays')}
              {field(
                'minSamples',
                'Only when at least this many listings have a recent rate',
                'conditions.minSamples',
              )}
            </>
          ) : null}
          {d.ruleType === 'min_stay' ? (
            <>
              {field('minNights', 'Minimum nights', 'conditions.minNights')}
              <div className="sm:col-span-2">
                {weekdayPicker('Only for arrivals on (leave empty for every day)')}
              </div>
            </>
          ) : null}
          {d.ruleType === 'gap_night'
            ? field(
                'maxGapNights',
                'Gaps of up to … nights',
                'conditions.maxGapNights',
                'A free gap this short between two stays can be booked for just the gap',
              )
            : null}
          {d.ruleType === 'date_range' || d.ruleType === 'event' ? (
            <p className="text-sm text-muted-foreground sm:col-span-2">
              Set the first and last night below.
            </p>
          ) : null}
        </div>

        {!restriction ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {d.ruleType !== 'competitor' ? (
              <FormField id="rule-adj" label="Adjustment" error={err('adjustmentType')}>
                <Select
                  id="rule-adj"
                  value={d.adjustmentType}
                  onChange={(e) => set('adjustmentType')(e.target.value as Draft['adjustmentType'])}
                >
                  <option value="percent">Percent of base (+/−)</option>
                  <option value="fixed">Amount in ₹ (+/−)</option>
                  <option value="set_price">Set the price (wins over everything)</option>
                </Select>
              </FormField>
            ) : null}
            {field(
              'adjustmentValue',
              d.ruleType === 'competitor'
                ? 'Largest change allowed (%)'
                : d.adjustmentType === 'percent'
                  ? 'Percent, e.g. 20 or -10'
                  : d.adjustmentType === 'fixed'
                    ? 'Amount in ₹, e.g. 500 or -300'
                    : 'Price in ₹',
              'adjustmentValue',
            )}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-3">
          {field(
            'startDate',
            d.ruleType === 'date_range' || d.ruleType === 'event'
              ? 'First night'
              : 'Active from (optional)',
            'startDate',
            undefined,
            'date',
          )}
          {field(
            'endDate',
            d.ruleType === 'date_range' || d.ruleType === 'event'
              ? 'Last night'
              : 'Active until (optional)',
            'endDate',
            undefined,
            'date',
          )}
          {field(
            'priority',
            'Priority (0–1000)',
            'priority',
            'Higher wins in its category',
            'number',
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={d.isActive}
            onChange={(e) => set('isActive')(e.target.checked)}
          />
          Active
        </label>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : rule ? 'Save rule' : 'Add rule'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
