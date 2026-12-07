'use client';

import { CopyIcon, KeyRoundIcon, RefreshCwIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  ACCOUNT_STATUS_LABELS,
  ACTIONS,
  CAPABILITY_LABELS,
  isActive,
  JOB_STATUS_LABELS,
  resultSummary,
  when,
  type AccountDetail,
  type Job,
  type JobLog,
  type JobStatus,
} from '@/lib/channels';

const JOB_VARIANT: Record<
  JobStatus,
  'success' | 'warning' | 'destructive' | 'outline' | 'primary'
> = {
  queued: 'outline',
  running: 'primary',
  succeeded: 'success',
  failed: 'warning',
  dead: 'destructive',
};

export function ConnectionManager({
  data,
  canManage,
}: {
  data: AccountDetail;
  canManage: boolean;
}) {
  const router = useRouter();
  const { account, channel } = data;
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [viewing, setViewing] = useState<Job | null>(null);
  const disabled = account.status === 'disabled';
  const working = data.jobs.some((j) => isActive(j.status));

  // While jobs are queued or running, refresh every 2 seconds to show progress.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(t);
  }, [working, router]);

  async function act(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice(await fn());
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  }

  const run = (type: string, label: string) =>
    act(type, async () => {
      const r = await api<{ id: string; deduplicated: boolean }>(
        `/channels/accounts/${account.id}/jobs`,
        { method: 'POST', body: { type } },
      );
      return r.deduplicated
        ? `${label} was already requested in the last minute; showing that run.`
        : `${label} queued.`;
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={
            account.status === 'connected'
              ? 'success'
              : account.status === 'error'
                ? 'destructive'
                : account.status === 'disabled'
                  ? 'outline'
                  : 'warning'
          }
        >
          {ACCOUNT_STATUS_LABELS[account.status]}
        </Badge>
        <span className="text-sm text-muted-foreground">
          Last checked {when(account.lastCheckedAt)} · last sync {when(account.lastSyncedAt)}
        </span>
        {canManage ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={Boolean(busy)}
            onClick={() =>
              act('toggle', async () => {
                await api(`/channels/accounts/${account.id}`, {
                  method: 'PATCH',
                  body: { enabled: disabled },
                });
                return disabled
                  ? 'Connection enabled.'
                  : 'Connection disabled; queued work was cancelled.';
              })
            }
          >
            {disabled ? 'Enable connection' : 'Disable connection'}
          </Button>
        ) : null}
      </div>
      {account.status === 'error' && account.lastError ? (
        <Alert variant="error">{account.lastError}</Alert>
      ) : null}
      {channel.kind === 'mock' ? (
        <Alert>
          <strong>Mock connector:</strong> a fake channel for development and testing. Nothing is
          sent to Airbnb, Booking.com or any real site.
        </Alert>
      ) : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Sync</CardTitle>
          <CardDescription>
            Each action goes into the queue. Temporary errors are retried up to 5 times with growing
            waits; asking twice within a minute does not run it twice. Sends cover the next 180
            nights for mapped listings.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {ACTIONS.map((a) => {
            const unsupported = a.needs !== null && !channel.capabilities[a.needs];
            return (
              <Button
                key={a.type}
                variant="outline"
                size="sm"
                disabled={
                  !canManage || disabled || unsupported || Boolean(busy) || !account.hasCredentials
                }
                title={
                  unsupported
                    ? `${channel.name} does not support ${CAPABILITY_LABELS[a.needs!].toLowerCase()}`
                    : !account.hasCredentials
                      ? 'Add credentials first'
                      : undefined
                }
                onClick={() => run(a.type, a.label)}
              >
                {busy === a.type ? (
                  <RefreshCwIcon className="animate-spin" aria-hidden="true" />
                ) : null}
                {a.label}
              </Button>
            );
          })}
        </CardContent>
      </Card>

      <Credentials
        data={data}
        canManage={canManage && !disabled}
        onSaved={(m) => {
          setNotice(m);
          router.refresh();
        }}
      />

      {data.webhook ? <Webhook data={data} canManage={canManage && !disabled} /> : null}

      <Listings
        data={data}
        canManage={canManage}
        onSaved={(m) => {
          setNotice(m);
          router.refresh();
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle as="h2">Activity</CardTitle>
          <CardDescription>The last 20 sync jobs for this connection.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.jobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing has run yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Sync jobs</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    {['Job', 'Status', 'Tries', 'Queued', 'Result', ''].map((h, i) => (
                      <th key={i} scope="col" className="py-2 pr-3 font-medium">
                        {h || <span className="sr-only">Actions</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.jobs.map((j) => (
                    <tr key={j.id} className="border-t align-top">
                      <td className="py-2 pr-3">
                        {j.label}
                        {j.trigger !== 'user' ? (
                          <span className="block text-xs text-muted-foreground">
                            by {j.trigger === 'webhook' ? 'webhook' : 'Bloomstone'}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={JOB_VARIANT[j.status]}>{JOB_STATUS_LABELS[j.status]}</Badge>
                        {j.status === 'failed' ? (
                          <span className="block text-xs text-muted-foreground">
                            next try {when(j.runAfter)}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {j.attempts}/{j.maxAttempts}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">{when(j.createdAt)}</td>
                      <td className="py-2 pr-3">
                        {j.lastError && j.status !== 'succeeded' ? (
                          <span className="text-destructive">{j.lastError}</span>
                        ) : (
                          resultSummary(j.result)
                        )}
                      </td>
                      <td className="py-2">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setViewing(j)}>
                            Log<span className="sr-only"> of {j.label}</span>
                          </Button>
                          {canManage &&
                          !disabled &&
                          (j.status === 'dead' || j.status === 'failed') ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={Boolean(busy)}
                              onClick={() =>
                                act(`retry-${j.id}`, async () => {
                                  await api(`/channels/jobs/${j.id}/retry`, { method: 'POST' });
                                  return `${j.label} queued again.`;
                                })
                              }
                            >
                              Retry<span className="sr-only"> {j.label}</span>
                            </Button>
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
      </Card>
      {viewing ? <JobLogDialog job={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}

function Credentials({
  data,
  canManage,
  onSaved,
}: {
  data: AccountDetail;
  canManage: boolean;
  onSaved: (msg: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
    if (!Object.keys(filled).length) return;
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      await api(`/channels/accounts/${data.account.id}/credentials`, {
        method: 'PUT',
        body: { values: filled },
      });
      setValues({});
      onSaved('Credentials saved. Testing the connection…');
    } catch (e2) {
      setError(errorMessage(e2));
      if (e2 instanceof ApiClientError) setErrors(e2.fieldErrors);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Credentials</CardTitle>
        <CardDescription>
          Stored encrypted on the server and never shown again: only the last 4 characters are
          displayed. Bloomstone never asks for your channel password.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          {data.credentials.map((c) => (
            <FormField
              key={c.key}
              id={`cred-${c.key}`}
              label={c.label}
              hint={
                c.set
                  ? `Saved ${when(c.updatedAt)}, ends in …${c.hint}. Enter a new value to replace it. ${c.help}`
                  : c.help
              }
              error={errors[`values.${c.key}`]}
            >
              <Input
                id={`cred-${c.key}`}
                type="password"
                autoComplete="off"
                spellCheck={false}
                disabled={!canManage}
                placeholder={c.set ? '••••••••' : ''}
                value={values[c.key] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [c.key]: e.target.value }))}
              />
            </FormField>
          ))}
          {canManage ? (
            <div>
              <Button type="submit" disabled={busy}>
                <KeyRoundIcon aria-hidden="true" /> {busy ? 'Saving…' : 'Save and test'}
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}

function Webhook({ data, canManage }: { data: AccountDetail; canManage: boolean }) {
  const w = data.webhook!;
  const [secret, setSecret] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string>();

  async function rotate() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ secret: string }>(
        `/channels/accounts/${data.account.id}/webhook-secret`,
        {
          method: 'POST',
        },
      );
      setSecret(r.secret);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const copy = async (what: string, v: string) => {
    await navigator.clipboard?.writeText(v).catch(() => undefined);
    setCopied(what);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Booking webhooks</CardTitle>
        <CardDescription>
          The channel sends booking events to this address. Every request must be signed (
          {w.signature.toUpperCase()}) with the signing secret; unsigned requests are refused, and
          an event delivered twice is processed once.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded bg-muted px-2 py-1 text-xs">{w.url}</code>
          <Button size="sm" variant="ghost" onClick={() => copy('url', w.url)}>
            <CopyIcon aria-hidden="true" /> {copied === 'url' ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="text-muted-foreground">
          Signing secret:{' '}
          {w.secretSet
            ? `set ${when(w.secretSetAt)}`
            : 'not set; webhooks are refused until you create one'}
        </p>
        {secret ? (
          <Alert variant="success">
            <span className="block">Copy this secret now. It will not be shown again.</span>
            <code className="mt-1 block break-all text-xs">{secret}</code>
            <Button
              size="sm"
              variant="ghost"
              className="mt-1"
              onClick={() => copy('secret', secret)}
            >
              <CopyIcon aria-hidden="true" /> {copied === 'secret' ? 'Copied' : 'Copy secret'}
            </Button>
          </Alert>
        ) : null}
        {canManage ? (
          <div>
            <Button size="sm" variant="outline" onClick={rotate} disabled={busy}>
              {w.secretSet ? 'Replace signing secret' : 'Create signing secret'}
            </Button>
            {w.secretSet ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Replacing it stops the old secret at once.
              </p>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Listings({
  data,
  canManage,
  onSaved,
}: {
  data: AccountDetail;
  canManage: boolean;
  onSaved: (msg: string) => void;
}) {
  const caps = data.channel.capabilities;
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Listings and units</CardTitle>
        <CardDescription>
          Map each listing on {data.channel.name} to one of your units. Reservations for unmapped
          listings are skipped and logged; each unit can be mapped to one listing per connection.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data.listings.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No listings yet. Use “Import listings” above once the connection works.
          </p>
        ) : (
          <ul className="divide-y">
            {data.listings.map((l) => (
              <ListingRow
                key={`${l.id}:${l.mapping?.unitId ?? ''}:${l.mapping?.syncAvailability}:${l.mapping?.syncRates}`}
                listing={l}
                units={data.units}
                canManage={canManage}
                canAvailability={caps.writeAvailability}
                canRates={caps.writeRates}
                onSaved={onSaved}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ListingRow({
  listing: l,
  units,
  canManage,
  canAvailability,
  canRates,
  onSaved,
}: {
  listing: AccountDetail['listings'][number];
  units: AccountDetail['units'];
  canManage: boolean;
  canAvailability: boolean;
  canRates: boolean;
  onSaved: (msg: string) => void;
}) {
  const [unitId, setUnitId] = useState(l.mapping?.unitId ?? '');
  const [avail, setAvail] = useState(l.mapping?.syncAvailability ?? canAvailability);
  const [rates, setRates] = useState(l.mapping?.syncRates ?? false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const changed =
    unitId !== (l.mapping?.unitId ?? '') ||
    (Boolean(unitId) &&
      (avail !== (l.mapping?.syncAvailability ?? canAvailability) ||
        rates !== (l.mapping?.syncRates ?? false)));

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/channels/listings/${l.id}/mapping`, {
        method: 'PUT',
        body: {
          unitId: unitId || null,
          syncAvailability: Boolean(unitId) && avail && canAvailability,
          syncRates: Boolean(unitId) && rates && canRates,
        },
      });
      const u = units.find((x) => x.id === unitId);
      onSaved(
        u ? `${l.externalListingId} mapped to ${u.code}.` : `${l.externalListingId} unmapped.`,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0 sm:w-56">
        <p className="font-medium">{l.name ?? l.externalListingId}</p>
        <p className="font-mono text-xs text-muted-foreground">{l.externalListingId}</p>
      </div>
      <label className="flex flex-1 flex-col gap-1 text-sm">
        <span className="sr-only">Unit for {l.externalListingId}</span>
        <Select value={unitId} disabled={!canManage} onChange={(e) => setUnitId(e.target.value)}>
          <option value="">Not mapped</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.propertyName} · {u.code} {u.name}
            </option>
          ))}
        </Select>
      </label>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={avail && canAvailability}
            disabled={!canManage || !unitId || !canAvailability}
            onChange={(e) => setAvail(e.target.checked)}
          />
          Send availability
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={rates && canRates}
            disabled={!canManage || !unitId || !canRates}
            onChange={(e) => setRates(e.target.checked)}
          />
          Send rates
        </label>
        {canManage ? (
          <Button size="sm" variant="secondary" disabled={!changed || busy} onClick={save}>
            Save<span className="sr-only"> mapping for {l.externalListingId}</span>
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive sm:basis-full">{error}</p> : null}
    </li>
  );
}

function JobLogDialog({ job, onClose }: { job: Job; onClose: () => void }) {
  const [logs, setLogs] = useState<JobLog[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    api<{ logs: JobLog[] }>(`/channels/jobs/${job.id}`)
      .then((r) => live && setLogs(r.logs))
      .catch((e: unknown) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [job.id]);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${job.label}: log`}
      description={`${JOB_STATUS_LABELS[job.status]} · ${job.attempts} of ${job.maxAttempts} tries`}
    >
      {error ? <Alert variant="error">{error}</Alert> : null}
      {!logs ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <ol className="flex flex-col gap-1 text-sm">
          {logs.map((l) => (
            <li key={l.id} className="flex gap-2">
              <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                {new Date(l.createdAt).toLocaleTimeString('en-IN')}
              </span>
              <span
                className={
                  l.level === 'error'
                    ? 'text-destructive'
                    : l.level === 'warn'
                      ? 'text-warning'
                      : undefined
                }
              >
                {l.level !== 'info' ? <span className="sr-only">{l.level}: </span> : null}
                {l.message}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
