import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { BookingForm } from '@/components/bookings/booking-form';
import type { BookableUnit, Booking, Channel } from '@/lib/bookings';
import { hasPermission } from '@/lib/me';
import { apiServer, apiServerOptional, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Edit booking' };

export default async function EditBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  if (!hasPermission(me, 'bookings.write')) redirect(`/bookings/${id}`);
  const [booking, units, channels] = await Promise.all([
    apiServerOptional<Booking>(`/bookings/${id}`),
    apiServer<{ items: BookableUnit[] }>('/units?status=active&pageSize=100'),
    apiServer<{ channels: Channel[] }>('/bookings/channels'),
  ]);
  if (!booking) notFound();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Edit {booking.reference}</h1>
        <p className="text-sm text-muted-foreground">
          Totals are recalculated when you save. Every change is kept in the booking history.
        </p>
      </div>
      <BookingForm
        mode={{ kind: 'edit', booking }}
        units={units.items}
        channels={channels.channels}
      />
    </div>
  );
}
