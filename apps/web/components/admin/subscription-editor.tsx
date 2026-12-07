'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  ADMIN_TRANSITIONS,
  fromLocalInput,
  overLimits,
  STATUS_LABELS,
  toLocalInput,
  type Plan,
  type Subscription,
  type Usage,
} from '@/lib/billing';
import type { SubscriptionStatus } from '@/lib/me';

export function SubscriptionEditor({
  tenantId,
  subscription: sub,
  notes,
  plans,
  usage,
}: {
  tenantId: string;
  subscription: Subscription | null;
  notes: string | null;
  plans: Plan[];
  usage: Usage;
}) {
  const router = useRouter();
  const [planCode, setPlanCode] = useState(sub?.planCode ?? plans[0]?.code ?? '');
  const [status, setStatus] = useState<SubscriptionStatus>(sub?.status ?? 'trialing');
  const [allowOverLimit, setAllowOverLimit] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const options: SubscriptionStatus[] = sub
    ? [sub.status, ...ADMIN_TRANSITIONS[sub.status]]
    : ['trialing', 'active'];
  const plan = plans.find((p) => p.code === planCode);
  const blockers = plan && plan.code !== sub?.planCode ? overLimits(plan, usage) : [];

  const submit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '');
    setBusy(true);
    setErrors({});
    setError(undefined);
    setSaved(false);
    try {
      await api(`/platform/tenants/${tenantId}/subscription`, {
        method: 'PATCH',
        body: {
          ...(planCode !== sub?.planCode ? { planCode } : {}),
          status,
          billingInterval: text('billingInterval'),
          trialEndsAt: fromLocalInput(text('trialEndsAt')),
          currentPeriodEnd: fromLocalInput(text('currentPeriodEnd')),
          graceUntil: fromLocalInput(text('graceUntil')),
          notes: text('notes').trim() || null,
          allowOverLimit,
        },
      });
      setSaved(true);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiClientError && Object.keys(e.fieldErrors).length)
        setErrors(e.fieldErrors);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
      <FormField id="sub-plan" label="Plan" error={errors.planCode}>
        <Select id="sub-plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
          {plans.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
              {p.isActive ? '' : ' (hidden)'}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="sub-status" label="Status" error={errors.status}>
        <Select
          id="sub-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}
        >
          {options.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="sub-interval" label="Billing period" error={errors.billingInterval}>
        <Select
          id="sub-interval"
          name="billingInterval"
          defaultValue={sub?.billingInterval ?? 'monthly'}
        >
          <option value="monthly">Monthly</option>
          <option value="annual">Annual</option>
        </Select>
      </FormField>
      <FormField id="sub-trial" label="Trial ends" error={errors.trialEndsAt}>
        <Input
          id="sub-trial"
          name="trialEndsAt"
          type="datetime-local"
          defaultValue={toLocalInput(sub?.trialEndsAt ?? null)}
        />
      </FormField>
      <FormField
        id="sub-period"
        label="Paid until (current period ends)"
        error={errors.currentPeriodEnd}
      >
        <Input
          id="sub-period"
          name="currentPeriodEnd"
          type="datetime-local"
          defaultValue={toLocalInput(sub?.currentPeriodEnd ?? null)}
        />
      </FormField>
      <FormField id="sub-grace" label="Grace period until" error={errors.graceUntil}>
        <Input
          id="sub-grace"
          name="graceUntil"
          type="datetime-local"
          defaultValue={toLocalInput(sub?.graceUntil ?? null)}
        />
      </FormField>
      <div className="sm:col-span-2">
        <FormField id="sub-notes" label="Note (internal)" error={errors.notes}>
          <Textarea
            id="sub-notes"
            name="notes"
            rows={2}
            maxLength={1000}
            defaultValue={notes ?? ''}
            placeholder="e.g. Pilot, paid by bank transfer until March"
          />
        </FormField>
      </div>
      {blockers.length ? (
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Alert variant="warning">
            {plan?.name} is smaller than this workspace: {blockers.join('; ')}. Nothing is deleted,
            but the workspace cannot add more until it is under the limit.
          </Alert>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={allowOverLimit}
              onChange={(e) => setAllowOverLimit(e.target.checked)}
            />
            Move it anyway
          </label>
        </div>
      ) : null}
      {error ? (
        <div className="sm:col-span-2">
          <Alert variant="error">{error}</Alert>
        </div>
      ) : null}
      {saved ? (
        <div className="sm:col-span-2">
          <Alert variant="success">Saved.</Alert>
        </div>
      ) : null}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={busy || (blockers.length > 0 && !allowOverLimit)}>
          {busy ? 'Saving…' : 'Save subscription'}
        </Button>
      </div>
    </form>
  );
}
