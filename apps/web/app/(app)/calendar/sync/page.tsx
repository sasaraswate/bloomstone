import { ArrowLeftIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { IcalManager, type UnitOption } from '@/components/ical/ical-manager';
import { Alert } from '@/components/ui/alert';
import type { Channel } from '@/lib/bookings';
import { feedSources, type FeedList } from '@/lib/ical';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Calendar sync (iCal)' };

export default async function CalendarSyncPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const [data, units, channels] = await Promise.all([
    apiServer<FeedList>('/calendar-feeds'),
    apiServer<{ items: UnitOption[] }>('/units?status=active&pageSize=100'),
    apiServer<{ channels: Channel[] }>('/bookings/channels'),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div>
        <Link
          href="/calendar"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Calendar
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Calendar sync (iCal)</h1>
        <p className="text-sm text-muted-foreground">
          Keep blocked dates in step with Airbnb, Booking.com and other sites using calendar links.
        </p>
      </div>
      <Alert>
        <strong>iCal shares dates only.</strong> It does not sync prices, guest names or contact
        details, payments, or changes to a booking, and each site reads the other&apos;s calendar on
        its own schedule (often every 30 minutes to a few hours). A booking made on two sites in
        that gap can still clash: the calendar flags such conflicts. This is not a full channel
        connection; those need each site&apos;s approval and arrive later.
      </Alert>
      <IcalManager
        data={data}
        units={units.items}
        sources={feedSources(channels.channels)}
        perms={{
          canManage: hasPermission(me, 'channels.manage'),
          canSync: hasPermission(me, 'calendar.write'),
        }}
      />
    </div>
  );
}
