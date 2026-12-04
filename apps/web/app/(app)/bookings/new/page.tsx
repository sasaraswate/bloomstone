import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BookingForm } from '@/components/bookings/booking-form';
import { Alert } from '@/components/ui/alert';
import type { BookableUnit, Channel } from '@/lib/bookings';
import { isDate } from '@/lib/calendar';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'New booking' };

export default async function NewBookingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasPermission(me, 'bookings.write')) redirect('/bookings');
  const sp = await searchParams;
  const [units, channels, summary] = await Promise.all([
    apiServer<{ items: BookableUnit[] }>('/units?status=active&pageSize=100'),
    apiServer<{ channels: Channel[] }>('/bookings/channels'),
    apiServer<{ today: string }>('/bookings/summary'),
  ]);
  const unitId = typeof sp.unitId === 'string' ? sp.unitId : '';
  const checkIn = typeof sp.checkIn === 'string' && isDate(sp.checkIn) ? sp.checkIn : summary.today;
  const checkOut =
    typeof sp.checkOut === 'string' && isDate(sp.checkOut) && sp.checkOut > checkIn
      ? sp.checkOut
      : undefined;
  const ordered = [...units.items].sort((a, b) => (a.id === unitId ? -1 : b.id === unitId ? 1 : 0));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New booking</h1>
        <p className="text-sm text-muted-foreground">
          A manual booking: direct, by phone, or copied from an OTA extranet.
        </p>
      </div>
      {units.items.length === 0 ? (
        <Alert>
          There are no active units to book yet.{' '}
          <Link href="/properties" className="underline">
            Add a property first
          </Link>
          .
        </Alert>
      ) : (
        <BookingForm
          mode={{ kind: 'create', defaultCheckIn: checkIn, defaultCheckOut: checkOut }}
          units={ordered}
          channels={channels.channels}
        />
      )}
    </div>
  );
}
