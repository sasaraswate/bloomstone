'use client';

import { PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import { FEATURE_LABELS, type AdminPlan } from '@/lib/billing';
import type { FeatureKey } from '@/lib/me';

const FEATURES = Object.keys(FEATURE_LABELS) as FeatureKey[];

/** Form values to the API body: blank limit = unlimited, blank price = not set. */
function body(f: FormData, withCode: boolean) {
  const text = (k: string) => String(f.get(k) ?? '').trim();
  const limit = (k: string) => (text(k) === '' ? null : Number(text(k)));
  const price = (k: string) => (text(k) === '' ? null : text(k));
  return {
    ...(withCode ? { code: text('code') } : {}),
    name: text('name'),
    description: text('description') || null,
    maxProperties: limit('maxProperties'),
    maxUnits: limit('maxUnits'),
    maxUsers: limit('maxUsers'),
    monthlyPrice: price('monthlyPrice'),
    annualPrice: price('annualPrice'),
    features: Object.fromEntries(FEATURES.map((k) => [k, f.get(`feature-${k}`) === 'on'])),
    providerPlanIds: {
      razorpay: { monthly: text('rzpMonthly') || null, annual: text('rzpAnnual') || null },
    },
    isActive: f.get('isActive') === 'on',
    sortOrder: Number(text('sortOrder') || 0),
  };
}

export function PlansEditor({
  plans,
  provider,
}: {
  plans: AdminPlan[];
  provider: { key: string; mode: string } | null;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <Alert>
        Prices are shown to customers but nothing is charged unless a Razorpay plan id is set and
        Razorpay is configured {provider ? '(it is, in test mode)' : '(it is not on this server)'}.
        Create the plan in the Razorpay dashboard (Test mode) first, then paste its id here.
        Lowering a limit deletes nothing; workspaces above it just cannot add more.
      </Alert>
      {plans.map((p) => (
        <PlanForm key={`${p.id}-${p.name}-${p.monthlyPrice}-${p.isActive}`} plan={p} />
      ))}
      {adding ? (
        <PlanForm onDone={() => setAdding(false)} />
      ) : (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => setAdding(true)}
        >
          <PlusIcon aria-hidden="true" /> New plan
        </Button>
      )}
    </div>
  );
}

function PlanForm({ plan, onDone }: { plan?: AdminPlan; onDone?: () => void }) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const id = plan?.code ?? 'new';

  const submit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setBusy(true);
    setErrors({});
    setError(undefined);
    setMessage(undefined);
    try {
      const f = new FormData(ev.currentTarget);
      if (plan) {
        const r = await api<{ workspacesOverLimit: number }>(`/platform/plans/${plan.id}`, {
          method: 'PATCH',
          body: body(f, false),
        });
        setMessage(
          r.workspacesOverLimit
            ? `Saved. ${r.workspacesOverLimit} workspace(s) on this plan are now above a limit and cannot add more.`
            : 'Saved.',
        );
      } else {
        await api('/platform/plans', { method: 'POST', body: body(f, true) });
        onDone?.();
      }
      router.refresh();
    } catch (e) {
      if (e instanceof ApiClientError && Object.keys(e.fieldErrors).length)
        setErrors(e.fieldErrors);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const f = (name: string) => `${id}-${name}`;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{plan ? plan.name : 'New plan'}</CardTitle>
          {plan ? <Badge variant="outline">{plan.code}</Badge> : null}
          {plan && !plan.isActive ? <Badge variant="warning">Hidden</Badge> : null}
          {plan ? (
            <span className="text-sm text-muted-foreground">
              {plan.liveSubscriptions} live subscription{plan.liveSubscriptions === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={submit}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          noValidate
          aria-label={plan ? `Edit ${plan.name}` : 'New plan'}
        >
          {!plan ? (
            <FormField id={f('code')} label="Code" error={errors.code}>
              <Input id={f('code')} name="code" required placeholder="pilot" />
            </FormField>
          ) : null}
          <FormField id={f('name')} label="Name" error={errors.name}>
            <Input id={f('name')} name="name" defaultValue={plan?.name} required />
          </FormField>
          <div className="sm:col-span-2">
            <FormField id={f('description')} label="Description" error={errors.description}>
              <Textarea
                id={f('description')}
                name="description"
                rows={1}
                defaultValue={plan?.description ?? ''}
              />
            </FormField>
          </div>
          <FormField
            id={f('maxProperties')}
            label="Max properties (blank = unlimited)"
            error={errors.maxProperties}
          >
            <Input
              id={f('maxProperties')}
              name="maxProperties"
              type="number"
              min={1}
              defaultValue={plan?.limits.properties ?? ''}
            />
          </FormField>
          <FormField
            id={f('maxUnits')}
            label="Max units (blank = unlimited)"
            error={errors.maxUnits}
          >
            <Input
              id={f('maxUnits')}
              name="maxUnits"
              type="number"
              min={1}
              defaultValue={plan?.limits.units ?? ''}
            />
          </FormField>
          <FormField
            id={f('maxUsers')}
            label="Max users (blank = unlimited)"
            error={errors.maxUsers}
          >
            <Input
              id={f('maxUsers')}
              name="maxUsers"
              type="number"
              min={1}
              defaultValue={plan?.limits.users ?? ''}
            />
          </FormField>
          <FormField id={f('sortOrder')} label="Order" error={errors.sortOrder}>
            <Input
              id={f('sortOrder')}
              name="sortOrder"
              type="number"
              min={0}
              defaultValue={plan?.sortOrder ?? 10}
            />
          </FormField>
          <FormField
            id={f('monthlyPrice')}
            label="Monthly price, INR (blank = not set)"
            error={errors.monthlyPrice}
          >
            <Input
              id={f('monthlyPrice')}
              name="monthlyPrice"
              inputMode="decimal"
              defaultValue={plan?.monthlyPrice ?? ''}
            />
          </FormField>
          <FormField
            id={f('annualPrice')}
            label="Annual price, INR (blank = not set)"
            error={errors.annualPrice}
          >
            <Input
              id={f('annualPrice')}
              name="annualPrice"
              inputMode="decimal"
              defaultValue={plan?.annualPrice ?? ''}
            />
          </FormField>
          <FormField
            id={f('rzpMonthly')}
            label="Razorpay plan id, monthly"
            error={errors['providerPlanIds.razorpay.monthly']}
          >
            <Input
              id={f('rzpMonthly')}
              name="rzpMonthly"
              placeholder="plan_…"
              defaultValue={plan?.providerPlanIds.razorpay?.monthly ?? ''}
            />
          </FormField>
          <FormField
            id={f('rzpAnnual')}
            label="Razorpay plan id, annual"
            error={errors['providerPlanIds.razorpay.annual']}
          >
            <Input
              id={f('rzpAnnual')}
              name="rzpAnnual"
              placeholder="plan_…"
              defaultValue={plan?.providerPlanIds.razorpay?.annual ?? ''}
            />
          </FormField>
          <fieldset className="flex flex-col gap-1 sm:col-span-2">
            <legend className="text-sm font-medium">Features</legend>
            {FEATURES.map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name={`feature-${k}`}
                  defaultChecked={plan?.features[k] ?? false}
                />
                {FEATURE_LABELS[k]}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 self-start text-sm sm:col-span-2">
            <input type="checkbox" name="isActive" defaultChecked={plan?.isActive ?? true} />
            Offered to customers
          </label>
          {error ? (
            <div className="sm:col-span-2 lg:col-span-4">
              <Alert variant="error">{error}</Alert>
            </div>
          ) : null}
          {message ? (
            <div className="sm:col-span-2 lg:col-span-4">
              <Alert variant="success">{message}</Alert>
            </div>
          ) : null}
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : plan ? `Save ${plan.name}` : 'Create plan'}
            </Button>
            {!plan ? (
              <Button type="button" variant="ghost" onClick={onDone}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
