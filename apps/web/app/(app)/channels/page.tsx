import { CalendarSyncIcon, CheckIcon, MinusIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AddConnection } from '@/components/channels/add-connection';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ACCOUNT_STATUS_LABELS,
  CAPABILITIES,
  CAPABILITY_LABELS,
  STATUS_LABELS,
  when,
  type AccountStatus,
  type IntegrationStatus,
  type Overview,
} from '@/lib/channels';
import { hasPermission, hasFeature } from '@/lib/me';
import { UpgradeNotice } from '@/components/billing/upgrade-notice';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Channels' };

const STATUS_VARIANT: Record<IntegrationStatus, 'success' | 'primary' | 'warning' | 'outline'> = {
  available: 'success',
  calendar_only: 'primary',
  dev_only: 'outline',
  awaiting_partner_approval: 'warning',
};
const ACCOUNT_VARIANT: Record<AccountStatus, 'success' | 'warning' | 'destructive' | 'outline'> = {
  connected: 'success',
  not_connected: 'warning',
  error: 'destructive',
  disabled: 'outline',
};

export default async function ChannelsPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasFeature(me, 'channel_manager')) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Channels</h1>
        <UpgradeNotice me={me} feature="channel_manager" />
      </div>
    );
  }
  const data = await apiServer<Overview>('/channels');
  const canManage = hasPermission(me, 'channels.manage');
  const connectable = data.channels.filter((c) => c.connectable);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Channels</h1>
          <p className="text-sm text-muted-foreground">
            Where your bookings come from, and exactly what each connection can do.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/calendar/sync">
            <CalendarSyncIcon aria-hidden="true" /> Calendar sync (iCal)
          </Link>
        </Button>
      </div>

      <Alert>
        <strong>No OTA is connected.</strong> Airbnb, Booking.com, Agoda, MakeMyTrip and Expedia
        only allow direct connections to approved partners, and Bloomstone does not have that
        approval yet. Until then, keep dates in step with{' '}
        <Link href="/calendar/sync" className="underline">
          iCal calendar sync
        </Link>{' '}
        (dates only) and enter their bookings by hand. Bloomstone never asks for your OTA passwords
        and never logs in to OTA websites for you.
      </Alert>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle as="h2">Your connections</CardTitle>
            <CardDescription>
              Connections sync through a queue: each run is logged, failures are retried, and
              nothing runs twice.
            </CardDescription>
          </div>
          {canManage && connectable.length > 0 ? <AddConnection channels={connectable} /> : null}
        </CardHeader>
        <CardContent>
          {data.accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {connectable.length === 0
                ? 'No channel can be connected on this server yet.'
                : 'No connections yet.'}
            </p>
          ) : (
            <ul className="divide-y">
              {data.accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <Link
                      href={`/channels/${a.id}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {a.displayName}
                    </Link>{' '}
                    <span className="text-sm text-muted-foreground">· {a.channelName}</span>
                    <p className="text-xs text-muted-foreground">
                      {a.mappedListings} of {a.listings} listing{a.listings === 1 ? '' : 's'} mapped
                      · last sync {when(a.lastSyncedAt)}
                      {a.pendingJobs ? ` · ${a.pendingJobs} in queue` : ''}
                      {a.failedJobs7d ? ` · ${a.failedJobs7d} failed this week` : ''}
                    </p>
                    {a.lastError && a.status === 'error' ? (
                      <p className="text-xs text-destructive">{a.lastError}</p>
                    ) : null}
                  </div>
                  <Badge variant={ACCOUNT_VARIANT[a.status]}>
                    {ACCOUNT_STATUS_LABELS[a.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">What each channel supports</CardTitle>
          <CardDescription>
            Taken from each connector&apos;s code, so it shows exactly what works today. A channel
            gets a capability only after its partner API is approved and tested with real,
            authorised credentials.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Channel capability matrix</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Channel
                  </th>
                  {CAPABILITIES.map((c) => (
                    <th key={c} scope="col" className="px-1 py-2 text-center font-medium">
                      {CAPABILITY_LABELS[c]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.channels.map((ch) => (
                  <tr key={ch.key} className="border-t align-top">
                    <th scope="row" className="min-w-56 py-2 pr-3 text-left font-normal">
                      <span className="flex flex-wrap items-center gap-1.5 font-medium">
                        {ch.name}
                        <Badge variant={STATUS_VARIANT[ch.status]}>
                          {STATUS_LABELS[ch.status]}
                        </Badge>
                      </span>
                      <span className="block text-xs text-muted-foreground">{ch.summary}</span>
                    </th>
                    {CAPABILITIES.map((c) => (
                      <td key={c} className="px-1 py-2 text-center">
                        {ch.capabilities[c] ? (
                          <CheckIcon className="mx-auto size-4 text-success" aria-label="Yes" />
                        ) : (
                          <MinusIcon
                            className="mx-auto size-4 text-muted-foreground/50"
                            aria-label="No"
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            iCal &ldquo;read&rdquo; imports another site&apos;s blocked dates and
            &ldquo;write&rdquo; publishes yours; it carries no rates, guest details or booking IDs.
            Direct and Manual are booking sources, not connections. What each OTA needs before it
            can be built is in the repository under apps/api/src/channels/adapters.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
