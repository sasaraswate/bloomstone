'use client';

import { CheckIcon, ExternalLinkIcon, MinusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { api, errorMessage } from '@/lib/api';
import {
  FEATURE_LABELS,
  LIMIT_LABELS,
  limitText,
  overLimits,
  priceFor,
  STATUS_LABELS,
  STATUS_VARIANTS,
  standingNotice,
  usagePercent,
  type BillingOverview,
  type Interval,
  type Plan,
  type PlanLimits,
} from '@/lib/billing';
import type { FeatureKey } from '@/lib/me';
import { formatMoney } from '@/lib/properties';
import { cn } from '@/lib/utils';

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '–';

export function BillingManager({ data, canManage }: { data: BillingOverview; canManage: boolean }) {
  const router = useRouter();
  const sub = data.subscription;
  const [interval, setInterval] = useState<Interval>(sub?.billingInterval ?? 'monthly');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const inTrial = data.standing.effectiveStatus === 'trialing';
  const notice = standingNotice(data.standing, { always: true });
  const pending = data.pendingCheckouts[0];

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };

  const choose = (plan: Plan) =>
    run(plan.code, async () => {
      if (inTrial) {
        await api('/billing/plan', { method: 'POST', body: { planCode: plan.code, interval } });
        router.refresh();
      } else {
        const r = await api<{ checkoutUrl: string | null }>('/billing/checkout', {
          method: 'POST',
          body: { planCode: plan.code, interval },
        });
        if (r.checkoutUrl) window.location.assign(r.checkoutUrl);
        else router.refresh();
      }
    });

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{sub ? `${sub.planName} plan` : 'No plan'}</CardTitle>
            {sub ? (
              <Badge variant={STATUS_VARIANTS[data.standing.effectiveStatus ?? sub.status]}>
                {STATUS_LABELS[data.standing.effectiveStatus ?? sub.status]}
              </Badge>
            ) : null}
            {sub ? (
              <Badge variant="outline">
                {sub.billingInterval === 'annual' ? 'Billed annually' : 'Billed monthly'}
              </Badge>
            ) : null}
          </div>
          <CardDescription>
            {sub
              ? 'Your subscription to Bloomstone. Limits apply to active properties, units and members.'
              : 'This workspace is managed by Bloomstone and has no plan limits.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {notice ? (
            <Alert variant={notice.tone}>
              <p className="font-medium">{notice.title}</p>
              <p>{notice.text}</p>
            </Alert>
          ) : null}
          {sub ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-4">
              <Fact label="Trial ends" value={fmtDate(sub.trialEndsAt)} />
              <Fact
                label={sub.status === 'cancelled' ? 'Access until' : 'Current period ends'}
                value={fmtDate(sub.currentPeriodEnd)}
              />
              <Fact label="Grace period until" value={fmtDate(sub.graceUntil)} />
              <Fact
                label="Paid through"
                value={sub.provider ? `${sub.provider} (test mode)` : 'Not paid online'}
              />
            </dl>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-3" aria-label="Usage">
            {(Object.keys(LIMIT_LABELS) as (keyof PlanLimits)[]).map((k) => (
              <Meter
                key={k}
                label={LIMIT_LABELS[k]}
                used={data.usage[k]}
                max={data.currentPlan ? data.currentPlan.limits[k] : null}
              />
            ))}
          </div>
          {canManage && sub ? (
            <div className="flex flex-wrap gap-2">
              {['trialing', 'active', 'past_due'].includes(sub.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmCancel(true)}
                >
                  {sub.status === 'trialing' ? 'Cancel trial' : 'Cancel subscription'}
                </Button>
              ) : null}
              {sub.status === 'cancelled' &&
              !sub.provider &&
              sub.trialEndsAt &&
              data.standing.access === 'full' ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy === 'resume'}
                  onClick={() =>
                    run('resume', async () => {
                      await api('/billing/resume', { method: 'POST' });
                      router.refresh();
                    })
                  }
                >
                  Resume trial
                </Button>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {pending?.checkoutUrl && canManage ? (
        <Alert variant="info">
          A payment was started on {fmtDate(pending.createdAt)} and is waiting for confirmation from{' '}
          {data.provider?.name ?? 'the payment provider'}.{' '}
          <a href={pending.checkoutUrl} className="font-medium underline">
            Continue to payment
          </a>
        </Alert>
      ) : null}

      <section aria-labelledby="plans-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="plans-heading" className="text-lg font-semibold">
            Plans
          </h2>
          <div role="radiogroup" aria-label="Billing period" className="flex gap-1">
            {(['monthly', 'annual'] as const).map((i) => (
              <Button
                key={i}
                type="button"
                size="sm"
                role="radio"
                aria-checked={interval === i}
                variant={interval === i ? 'secondary' : 'ghost'}
                onClick={() => setInterval(i)}
              >
                {i === 'monthly' ? 'Monthly' : 'Annual'}
              </Button>
            ))}
          </div>
        </div>
        <ProviderNote data={data} inTrial={inTrial} />
        <div className="grid gap-4 md:grid-cols-3">
          {data.plans.map((plan) => {
            const isCurrent = sub?.planId === plan.id;
            const sameInterval = sub?.billingInterval === interval;
            const blockers = overLimits(plan, data.usage);
            const price = priceFor(plan, interval);
            const payable = plan.payable[interval];
            const isSelected =
              isCurrent &&
              sameInterval &&
              // The effective status: a trial past its end date is expired even before the sweep runs.
              ['trialing', 'active', 'past_due'].includes(data.standing.effectiveStatus ?? '');
            const disabledReason = isSelected
              ? null
              : blockers.length
                ? `Too small for this workspace: ${blockers.join('; ')}.`
                : !inTrial && !payable
                  ? 'Not available for online payment yet. Contact support.'
                  : null;
            const buttonText =
              busy === plan.code
                ? 'Please wait…'
                : isSelected
                  ? 'Your plan'
                  : inTrial
                    ? 'Switch to this plan'
                    : 'Subscribe';
            return (
              <Card key={plan.id} className={cn(isCurrent && 'border-primary')}>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <CardTitle>{plan.name}</CardTitle>
                    {isCurrent ? <Badge variant="primary">Current</Badge> : null}
                  </div>
                  {plan.description ? <CardDescription>{plan.description}</CardDescription> : null}
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-sm">
                  <p className="text-2xl font-semibold tabular-nums">
                    {price ? (
                      <>
                        {formatMoney(price, plan.currency)}
                        <span className="text-sm font-normal text-muted-foreground">
                          {interval === 'annual' ? ' / year' : ' / month'}
                        </span>
                      </>
                    ) : (
                      <span className="text-base font-medium text-muted-foreground">
                        Price to be announced
                      </span>
                    )}
                  </p>
                  <ul className="flex flex-col gap-1">
                    {(Object.keys(LIMIT_LABELS) as (keyof PlanLimits)[]).map((k) => (
                      <li key={k}>
                        <span className="font-medium">{limitText(plan.limits[k])}</span>{' '}
                        {LIMIT_LABELS[k].toLowerCase()}
                      </li>
                    ))}
                    {(Object.keys(FEATURE_LABELS) as FeatureKey[]).map((f) => (
                      <li key={f} className="flex items-center gap-1.5">
                        {plan.features[f] ? (
                          <CheckIcon className="size-4 text-success" aria-label="Included" />
                        ) : (
                          <MinusIcon
                            className="size-4 text-muted-foreground"
                            aria-label="Not included"
                          />
                        )}
                        <span className={cn(!plan.features[f] && 'text-muted-foreground')}>
                          {FEATURE_LABELS[f]}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {canManage ? (
                    <Button
                      type="button"
                      disabled={isSelected || Boolean(disabledReason) || busy === plan.code}
                      onClick={() => choose(plan)}
                      // Starts with the visible text, so voice control can use what it shows.
                      aria-label={`${buttonText}: ${plan.name}, ${interval}`}
                    >
                      {buttonText}
                      {!inTrial && payable && !isSelected ? (
                        <ExternalLinkIcon aria-hidden="true" />
                      ) : null}
                    </Button>
                  ) : null}
                  {disabledReason && canManage ? (
                    <p className="text-xs text-muted-foreground">{disabledReason}</p>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Billing history</CardTitle>
          <CardDescription>
            Payments recorded from the payment provider. Bloomstone never sees or stores card
            details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Number</th>
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 pr-3 font-medium">Period</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.invoices.map((i) => (
                    <tr key={i.id}>
                      <td className="py-2 pr-3 font-mono text-xs">{i.number}</td>
                      <td className="py-2 pr-3">{fmtDate(i.paidAt ?? i.issuedAt)}</td>
                      <td className="py-2 pr-3">
                        {i.periodStart
                          ? `${fmtDate(i.periodStart)} – ${fmtDate(i.periodEnd)}`
                          : '–'}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge
                          variant={
                            i.status === 'paid'
                              ? 'success'
                              : i.status === 'failed'
                                ? 'destructive'
                                : 'outline'
                          }
                        >
                          {i.status === 'paid'
                            ? 'Paid'
                            : i.status === 'failed'
                              ? 'Payment failed'
                              : i.status}
                        </Badge>
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {formatMoney(i.total, i.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Third-party costs</CardTitle>
          <CardDescription>
            Not part of the Bloomstone subscription fee and never collected by Bloomstone. Each is
            charged by the provider itself, under its own terms.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Service</th>
                  <th className="py-2 pr-3 font-medium">Paid to</th>
                  <th className="py-2 pr-3 font-medium">Cost</th>
                  <th className="py-2 font-medium">When</th>
                </tr>
              </thead>
              <tbody className="divide-y align-top">
                {data.thirdPartyCosts.map((c) => (
                  <tr key={c.service}>
                    <td className="py-2 pr-3 font-medium">{c.service}</td>
                    <td className="py-2 pr-3">{c.paidTo}</td>
                    <td className="py-2 pr-3">{c.cost}</td>
                    <td className="py-2">{c.when}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {confirmCancel ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setConfirmCancel(false)}
          title={sub?.status === 'trialing' ? 'Cancel the trial?' : 'Cancel the subscription?'}
          description="Nothing is deleted. You keep full access until the end of the period already paid for (or the trial), then the workspace becomes read-only."
        >
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmCancel(false)}>
              Keep it
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy === 'cancel'}
              onClick={() =>
                run('cancel', async () => {
                  await api('/billing/cancel', { method: 'POST' });
                  setConfirmCancel(false);
                  router.refresh();
                })
              }
            >
              {busy === 'cancel' ? 'Cancelling…' : 'Cancel'}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function Meter({ label, used, max }: { label: string; used: number; max: number | null }) {
  const pct = usagePercent(used, max);
  return (
    <div className="flex flex-col gap-1 rounded-md border p-3">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums">
          {used} of {limitText(max)}
        </span>
      </div>
      {pct !== null ? (
        <div
          className="h-2 rounded-full bg-muted"
          role="meter"
          aria-label={`${label} used`}
          aria-valuemin={0}
          aria-valuemax={max ?? 0}
          aria-valuenow={used}
        >
          <div
            className={cn(
              'h-2 rounded-full',
              pct >= 100 ? 'bg-destructive' : pct >= 80 ? 'bg-warning' : 'bg-primary',
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

function ProviderNote({ data, inTrial }: { data: BillingOverview; inTrial: boolean }) {
  if (inTrial) {
    return (
      <p className="text-sm text-muted-foreground">
        During the free trial you can switch plans at any time, without paying.
      </p>
    );
  }
  if (!data.provider) {
    return (
      <Alert>
        Online payment is not set up yet, so no plan can be bought here. During the pilot,
        Bloomstone support changes plans for you.
      </Alert>
    );
  }
  return (
    <Alert>
      Payments go through {data.provider.name} in <strong>test mode</strong>: no real money is
      charged. Card details are entered on {data.provider.name}’s page, never here.
    </Alert>
  );
}
