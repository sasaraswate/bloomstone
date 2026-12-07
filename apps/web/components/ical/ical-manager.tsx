'use client';

import {
  CopyIcon,
  DownloadIcon,
  HistoryIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCwIcon,
  Trash2Icon,
  UploadIcon,
} from 'lucide-react';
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
import { shortDate, type Channel } from '@/lib/bookings';
import {
  feedState,
  POLL_INTERVALS,
  relativeTime,
  runSummary,
  type ExportFeed,
  type FeedList,
  type ImportFeed,
  type SyncRun,
} from '@/lib/ical';

export interface UnitOption {
  id: string;
  code: string;
  name: string;
  propertyName: string;
}

interface Perms {
  canManage: boolean;
  canSync: boolean;
}

const fieldError = (e: unknown, path: string) =>
  e instanceof ApiClientError ? e.fieldErrors?.[path] : undefined;

export function IcalManager({
  data,
  units,
  sources,
  perms,
}: {
  data: FeedList;
  units: UnitOption[];
  sources: Channel[];
  perms: Perms;
}) {
  return (
    <div className="flex flex-col gap-6">
      <ImportSection feeds={data.imports} units={units} sources={sources} perms={perms} />
      <ExportSection feeds={data.exports} units={units} sources={sources} perms={perms} />
    </div>
  );
}

// ---------------------------------------------------------------- import

function ImportSection({
  feeds,
  units,
  sources,
  perms,
}: {
  feeds: ImportFeed[];
  units: UnitOption[];
  sources: Channel[];
  perms: Perms;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DownloadIcon className="size-5" aria-hidden="true" /> Import: calendars from other sites
        </CardTitle>
        <CardDescription>
          Paste a unit&apos;s iCal export link from Airbnb, Booking.com or another site. Its booked
          dates appear on your calendar as external blocks (dates only: no guest details or prices).
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {feeds.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calendars imported yet.</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Imported calendars">
            {feeds.map((f) => (
              <ImportFeedItem key={f.id} feed={f} perms={perms} />
            ))}
          </ul>
        )}
        {perms.canManage ? (
          <AddImportForm units={units} sources={sources} />
        ) : (
          <p className="text-xs text-muted-foreground">
            Only owners and admins can connect or remove calendar links.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function ImportFeedItem({ feed: f, perms }: { feed: ImportFeed; perms: Perms }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [runs, setRuns] = useState<SyncRun[] | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [editing, setEditing] = useState(false);
  const state = feedState(f);

  async function act(name: string, fn: () => Promise<unknown>, done?: (r: unknown) => string) {
    setBusy(name);
    setMsg(null);
    try {
      const r = await fn();
      if (done) setMsg({ ok: true, text: done(r) });
      router.refresh();
      if (runs) setRuns((await api<{ items: SyncRun[] }>(`/calendar-feeds/${f.id}/runs`)).items);
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="rounded-lg border p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {f.unitCode}{' '}
            <span className="font-normal text-muted-foreground">· {f.propertyName}</span>
          </p>
          <p className="text-sm">
            {f.label}
            {f.urlHost ? <span className="text-muted-foreground"> · {f.urlHost}</span> : null}
          </p>
        </div>
        <Badge variant={state.variant}>{state.label}</Badge>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Last successful sync</dt>
          <dd>{relativeTime(f.lastSuccessAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Next sync</dt>
          <dd>
            {f.status === 'paused'
              ? 'paused'
              : f.nextRunAt && new Date(f.nextRunAt).getTime() <= Date.now()
                ? 'due now'
                : relativeTime(f.nextRunAt)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Checks</dt>
          <dd>
            {POLL_INTERVALS.find(([m]) => m === f.pollIntervalMinutes)?.[1] ??
              `${f.pollIntervalMinutes} min`}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Upcoming blocked stays</dt>
          <dd>{f.upcomingBlocks}</dd>
        </div>
      </dl>
      {f.lastError ? (
        <Alert variant="error" className="mt-2">
          {f.lastError}
          {f.consecutiveFailures > 1
            ? ` (failed ${f.consecutiveFailures} times in a row; retrying with longer gaps)`
            : ''}
        </Alert>
      ) : null}
      {msg ? (
        <Alert variant={msg.ok ? 'success' : 'error'} className="mt-2">
          {msg.text}
        </Alert>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {perms.canSync ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() =>
              act(
                'sync',
                () => api<SyncRun>(`/calendar-feeds/${f.id}/sync`, { method: 'POST' }),
                (r) => {
                  const run = r as SyncRun;
                  return run.status === 'failed'
                    ? `Sync failed: ${run.error}`
                    : `Synced: ${runSummary(run)}.`;
                },
              )
            }
          >
            <RefreshCwIcon
              aria-hidden="true"
              className={busy === 'sync' ? 'animate-spin' : undefined}
            />
            {busy === 'sync' ? 'Syncing…' : 'Sync now'}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={runs !== null}
          onClick={async () => {
            if (runs) return setRuns(null);
            try {
              setRuns((await api<{ items: SyncRun[] }>(`/calendar-feeds/${f.id}/runs`)).items);
            } catch (e) {
              setMsg({ ok: false, text: errorMessage(e) });
            }
          }}
        >
          <HistoryIcon aria-hidden="true" /> {runs ? 'Hide history' : 'Sync history'}
        </Button>
        {perms.canManage ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy !== null}
              onClick={() =>
                act('pause', () =>
                  api(`/calendar-feeds/${f.id}`, {
                    method: 'PATCH',
                    body: { paused: f.status !== 'paused' },
                  }),
                )
              }
            >
              {f.status === 'paused' ? (
                <PlayIcon aria-hidden="true" />
              ) : (
                <PauseIcon aria-hidden="true" />
              )}
              {f.status === 'paused' ? 'Resume' : 'Pause'}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Settings
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2Icon aria-hidden="true" /> Disconnect
            </Button>
          </>
        ) : null}
      </div>
      {runs ? <RunHistory runs={runs} /> : null}

      <Dialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Disconnect this calendar?"
        description={`${f.label} for ${f.unitCode}`}
      >
        <p className="text-sm">
          Its {f.upcomingBlocks} upcoming blocked stay{f.upcomingBlocks === 1 ? '' : 's'} will be
          removed from your calendar, so those dates will show as free here. Past sync history is
          kept.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setConfirmRemove(false)}>
            Keep it
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy !== null}
            onClick={async () => {
              await act('remove', () => api(`/calendar-feeds/${f.id}/remove`, { method: 'POST' }));
              setConfirmRemove(false);
            }}
          >
            Disconnect
          </Button>
        </div>
      </Dialog>
      <EditImportDialog feed={f} open={editing} onOpenChange={setEditing} />
    </li>
  );
}

function RunHistory({ runs }: { runs: SyncRun[] }) {
  if (runs.length === 0) return <p className="mt-3 text-sm text-muted-foreground">No syncs yet.</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Recent syncs, newest first</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-medium">When</th>
            <th className="py-1 pr-3 font-medium">How</th>
            <th className="py-1 pr-3 font-medium">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {runs.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="py-1.5 pr-3 whitespace-nowrap">
                {new Date(r.startedAt).toLocaleString('en-IN', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </td>
              <td className="py-1.5 pr-3">{r.trigger === 'manual' ? 'Manual' : 'Scheduled'}</td>
              <td className={r.status === 'failed' ? 'py-1.5 text-destructive' : 'py-1.5'}>
                {runSummary(r)}
                {r.eventsSkipped ? (
                  <span className="text-muted-foreground">
                    {' '}
                    · {r.eventsSkipped} past or unusable events ignored
                  </span>
                ) : null}
                {r.changes?.length ? (
                  <ul className="mt-1 text-xs text-muted-foreground">
                    {r.changes.slice(0, 10).map((c, i) => (
                      <li key={i}>
                        {c.action === 'created'
                          ? 'Added'
                          : c.action === 'updated'
                            ? 'Changed'
                            : 'Removed'}{' '}
                        {shortDate(c.startDate)} → {shortDate(c.endDate)}
                      </li>
                    ))}
                    {r.changes.length > 10 ? <li>and {r.changes.length - 10} more</li> : null}
                  </ul>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EditImportDialog({
  feed: f,
  open,
  onOpenChange,
}: {
  feed: ImportFeed;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const [label, setLabel] = useState(f.label);
  const [interval, setIntervalMin] = useState(String(f.pollIntervalMinutes));
  const [url, setUrl] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(`/calendar-feeds/${f.id}`, {
        method: 'PATCH',
        body: { label, pollIntervalMinutes: Number(interval), ...(url.trim() ? { url } : {}) },
      });
      setUrl('');
      onOpenChange(false);
      router.refresh();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Calendar settings"
      description={`${f.unitCode} · ${f.label}`}
    >
      <form onSubmit={save} className="flex flex-col gap-3">
        <FormField id={`lbl-${f.id}`} label="Name" error={fieldError(err, 'label')}>
          <Input
            id={`lbl-${f.id}`}
            value={label}
            maxLength={80}
            onChange={(e) => setLabel(e.target.value)}
          />
        </FormField>
        <FormField id={`int-${f.id}`} label="Check for changes">
          <Select
            id={`int-${f.id}`}
            value={interval}
            onChange={(e) => setIntervalMin(e.target.value)}
          >
            {POLL_INTERVALS.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          id={`url-${f.id}`}
          label="Replace the link (optional)"
          hint={`The saved link (${f.urlHost ?? 'hidden'}) is not shown. Paste a new one only if the other site gave you a new link.`}
          error={fieldError(err, 'url')}
        >
          <Input
            id={`url-${f.id}`}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
          />
        </FormField>
        {err && !fieldError(err, 'url') && !fieldError(err, 'label') ? (
          <Alert variant="error">{errorMessage(err)}</Alert>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function AddImportForm({ units, sources }: { units: UnitOption[]; sources: Channel[] }) {
  const router = useRouter();
  const [form, setForm] = useState({
    unitId: units[0]?.id ?? '',
    sourceKey: sources[0]?.key ?? '',
    url: '',
    label: '',
    interval: '30',
  });
  const [err, setErr] = useState<unknown>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      const r = await api<{ id: string; run: SyncRun }>('/calendar-feeds/import', {
        method: 'POST',
        body: {
          unitId: form.unitId,
          sourceKey: form.sourceKey,
          url: form.url,
          label: form.label,
          pollIntervalMinutes: Number(form.interval),
        },
      });
      setResult(
        r.run.status === 'failed'
          ? {
              ok: false,
              text: `Saved, but the first sync failed: ${r.run.error} It will retry automatically.`,
            }
          : { ok: true, text: `Connected. First sync: ${runSummary(r.run)}.` },
      );
      setForm((f) => ({ ...f, url: '', label: '' }));
      router.refresh();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

  if (units.length === 0) return <p className="text-sm text-muted-foreground">Add a unit first.</p>;
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-lg border border-dashed p-3"
      aria-label="Connect a calendar"
    >
      <p className="text-sm font-medium">Connect a calendar</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField id="imp-unit" label="Unit" error={fieldError(err, 'unitId')}>
          <Select id="imp-unit" value={form.unitId} onChange={set('unitId')}>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.propertyName}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="imp-source" label="From" error={fieldError(err, 'sourceKey')}>
          <Select id="imp-source" value={form.sourceKey} onChange={set('sourceKey')}>
            {sources.map((s) => (
              <option key={s.key} value={s.key}>
                {s.key === 'ical' ? 'Other site (iCal)' : s.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="imp-interval" label="Check for changes">
          <Select id="imp-interval" value={form.interval} onChange={set('interval')}>
            {POLL_INTERVALS.map(([m, l]) => (
              <option key={m} value={m}>
                {l}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <FormField
        id="imp-url"
        label="iCal link (export URL)"
        hint="Find it in the other site's calendar settings, e.g. Airbnb: Calendar → Availability → Connect calendars → Export. Treat it like a password."
        error={fieldError(err, 'url')}
      >
        <Input
          id="imp-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          required
          value={form.url}
          onChange={set('url')}
          placeholder="https://…/calendar.ics"
          aria-invalid={Boolean(fieldError(err, 'url'))}
        />
      </FormField>
      <FormField id="imp-label" label="Name (optional)" hint="Defaults to the site's name.">
        <Input id="imp-label" value={form.label} maxLength={80} onChange={set('label')} />
      </FormField>
      {err && !fieldError(err, 'url') ? <Alert variant="error">{errorMessage(err)}</Alert> : null}
      {result ? <Alert variant={result.ok ? 'success' : 'error'}>{result.text}</Alert> : null}
      <Button type="submit" disabled={busy} className="self-start">
        {busy ? 'Connecting and syncing…' : 'Connect calendar'}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- export

function ExportSection({
  feeds,
  units,
  sources,
  perms,
}: {
  feeds: ExportFeed[];
  units: UnitOption[];
  sources: Channel[];
  perms: Perms;
}) {
  const router = useRouter();
  const [shown, setShown] = useState<{ title: string; url: string } | null>(null);
  const [form, setForm] = useState({ unitId: units[0]?.id ?? '', sourceKey: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'rotate' | 'revoke'; feed: ExportFeed } | null>(
    null,
  );

  async function run(name: string, fn: () => Promise<{ url?: string } | unknown>, title?: string) {
    setBusy(name);
    setErr(null);
    try {
      const r = (await fn()) as { url?: string };
      if (r?.url && title) setShown({ title, url: r.url });
      router.refresh();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UploadIcon className="size-5" aria-hidden="true" /> Export: your availability for other
          sites
        </CardTitle>
        <CardDescription>
          A private link per unit that other sites can import. It lists only blocked dates as
          &ldquo;Not available&rdquo;: never guest names, contact details, prices or notes.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {feeds.length === 0 ? (
          <p className="text-sm text-muted-foreground">No export links yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border" aria-label="Export links">
            {feeds.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {f.unitCode}{' '}
                    <span className="font-normal text-muted-foreground">· {f.propertyName}</span>
                  </p>
                  <p className="text-sm">{f.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {f.lastFetchedAt
                      ? `Last read by the other site ${relativeTime(f.lastFetchedAt)}`
                      : 'Not read by any site yet'}
                  </p>
                </div>
                {perms.canManage ? (
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirm({ kind: 'rotate', feed: f })}
                    >
                      <RotateCwIcon aria-hidden="true" /> New link
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => setConfirm({ kind: 'revoke', feed: f })}
                    >
                      <Trash2Icon aria-hidden="true" /> Revoke
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {err ? <Alert variant="error">{err}</Alert> : null}
        {perms.canManage && units.length > 0 ? (
          <form
            className="flex flex-col gap-3 rounded-lg border border-dashed p-3 sm:flex-row sm:items-end"
            aria-label="Create an export link"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                'create',
                () =>
                  api('/calendar-feeds/export', {
                    method: 'POST',
                    body: { unitId: form.unitId, sourceKey: form.sourceKey || null },
                  }),
                'Your new export link',
              );
            }}
          >
            <div className="flex-1">
              <FormField id="exp-unit" label="Unit">
                <Select
                  id="exp-unit"
                  value={form.unitId}
                  onChange={(e) => setForm((f) => ({ ...f, unitId: e.target.value }))}
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code} · {u.propertyName}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <div className="flex-1">
              <FormField
                id="exp-site"
                label="For which site"
                hint="Its own bookings are left out of this link."
              >
                <Select
                  id="exp-site"
                  value={form.sourceKey}
                  onChange={(e) => setForm((f) => ({ ...f, sourceKey: e.target.value }))}
                >
                  <option value="">Any site</option>
                  {sources
                    .filter((s) => s.key !== 'ical')
                    .map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.name}
                      </option>
                    ))}
                </Select>
              </FormField>
            </div>
            <Button type="submit" disabled={busy !== null}>
              {busy === 'create' ? 'Creating…' : 'Create export link'}
            </Button>
          </form>
        ) : null}
      </CardContent>

      <Dialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === 'rotate' ? 'Create a new link?' : 'Revoke this link?'}
        description={confirm ? `${confirm.feed.unitCode} · ${confirm.feed.label}` : undefined}
      >
        <p className="text-sm">
          {confirm?.kind === 'rotate'
            ? 'The current link stops working immediately. Paste the new link into the other site, or it will stop receiving your availability.'
            : 'The link stops working immediately and the other site will no longer receive your availability.'}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={confirm?.kind === 'revoke' ? 'destructive' : 'default'}
            disabled={busy !== null}
            onClick={() => {
              if (!confirm) return;
              const f = confirm.feed;
              void (confirm.kind === 'rotate'
                ? run(
                    'rotate',
                    () => api(`/calendar-feeds/${f.id}/rotate`, { method: 'POST' }),
                    `New link for ${f.unitCode}`,
                  )
                : run('revoke', () => api(`/calendar-feeds/${f.id}/remove`, { method: 'POST' })));
            }}
          >
            {confirm?.kind === 'rotate' ? 'Create new link' : 'Revoke link'}
          </Button>
        </div>
      </Dialog>
      <ShownLinkDialog shown={shown} onClose={() => setShown(null)} />
    </Card>
  );
}

function ShownLinkDialog({
  shown,
  onClose,
}: {
  shown: { title: string; url: string } | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={shown !== null}
      onOpenChange={(o) => {
        if (!o) {
          setCopied(false);
          onClose();
        }
      }}
      title={shown?.title ?? ''}
      description="Copy it now: for your security it is not shown again."
    >
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Input
            readOnly
            value={shown?.url ?? ''}
            aria-label="Export link"
            className="font-mono text-xs"
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              if (!shown) return;
              try {
                await navigator.clipboard.writeText(shown.url);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            <CopyIcon aria-hidden="true" /> {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Paste it into the other site&apos;s &ldquo;import calendar&rdquo; setting for this unit.
          Anyone with the link can see which dates are blocked (nothing else), so share it only with
          that site. If it leaks, create a new link.
        </p>
        <Button type="button" className="self-end" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}
