import { DownloadIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BookingCsvImport } from '@/components/bookings/booking-csv-import';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { hasPermission } from '@/lib/me';
import { getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Import bookings' };

const COLUMNS: [string, string][] = [
  [
    'property_code *, unit_code *',
    'The codes from Properties, e.g. GOA and G-101. One guest with several units: list them in one row, separated by commas, e.g. "D-101,D-102,D-103". That row becomes one booking per unit, with the guests and amounts shared out evenly.',
  ],
  ['check_in *, check_out *', 'YYYY-MM-DD. Check-out is the day the guest leaves.'],
  [
    'status',
    'confirmed (default), pending, inquiry, checked_in (stay in progress) or checked_out (stay ended). Cancelled bookings are not imported.',
  ],
  ['guest_name *', 'At least 2 characters.'],
  ['guest_email, guest_phone, guest_country', 'Optional. Country as a two-letter code, e.g. IN.'],
  [
    'adults, children, infants',
    'Whole numbers. Default 1, 0, 0. Infants do not count towards capacity.',
  ],
  [
    'channel, external_booking_id',
    'Where the booking came from: airbnb, booking_com, agoda, makemytrip, expedia, direct or manual (default). With an OTA booking ID, importing the file again never duplicates it.',
  ],
  [
    'room_revenue, cleaning_fee, extra_fees, discount_amount, tax_amount, ota_commission, payment_fees',
    'Amounts in the property currency. Room revenue defaults to the base rate × nights; the rest to 0.',
  ],
  ['internal_notes', 'Optional, staff only.'],
];

export default async function ImportBookingsPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const canWrite = hasPermission(me, 'bookings.write');
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/bookings" className="text-sm text-muted-foreground hover:underline">
          ← Bookings
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Import existing bookings</h1>
        <p className="text-sm text-muted-foreground">
          Bring in the reservations you already have, so the calendar, housekeeping and reports
          start complete. Use only booking data you are allowed to use.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Template</CardTitle>
            <CardDescription>
              One row per booking (several units in one row for a group). The template has three
              example rows; replace them with your own.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <a href="/api/v1/bookings/import/template" download>
                <DownloadIcon aria-hidden="true" /> CSV template
              </a>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Import</CardTitle>
            <CardDescription>
              The file is checked first: units, dates, capacity, channels and overlaps with existing
              bookings and with other rows. It is imported only if every row is valid. Bookings
              already imported are left unchanged, so importing the same file twice is safe.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BookingCsvImport canWrite={canWrite} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>File format</CardTitle>
          <CardDescription>
            UTF-8 CSV with a header row; columns in any order. * required.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y text-sm">
            {COLUMNS.map(([c, d]) => (
              <div key={c} className="grid gap-1 py-2 sm:grid-cols-[minmax(0,2fr)_3fr] sm:gap-4">
                <dt className="font-mono text-xs break-words">{c}</dt>
                <dd className="text-muted-foreground">{d}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
