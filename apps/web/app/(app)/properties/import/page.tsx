import { DownloadIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CsvImport } from '@/components/properties/csv-import';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { hasPermission } from '@/lib/me';
import { getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Import and export properties' };

const COLUMNS: [string, string][] = [
  [
    'property_code *',
    'Your code for the property, e.g. DAPOLI. Rows with the same code belong to one property.',
  ],
  [
    'property_name *, city *, country_code *, time_zone *, currency *',
    'Required for each property (first row of the property; later rows may leave them blank).',
  ],
  [
    'address_line1, address_line2, state, postal_code, latitude, longitude',
    'Optional. Give latitude and longitude together.',
  ],
  ['check_in_time, check_out_time', '24-hour HH:MM. Default 14:00 and 11:00.'],
  ['description, house_rules', 'Optional text.'],
  ['property_amenities, unit_amenities', 'Amenity keys separated by ; e.g. wifi;parking;pool'],
  [
    'unit_code, unit_name, unit_type',
    'One row per unit. Types: studio, 1bhk, 2bhk, 3bhk, 4bhk_plus, villa, room, other. Leave all unit columns blank for a property without units.',
  ],
  ['bedrooms, bathrooms, max_guests', 'Numbers. Bathrooms in halves, e.g. 1.5.'],
  [
    'base_rate, min_rate, max_rate',
    'Nightly amounts in the property currency, minimum ≤ base ≤ maximum.',
  ],
  ['unit_status', 'active (default) or inactive.'],
];

export default async function ImportPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const canWrite = hasPermission(me, 'properties.write');
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/properties" className="text-sm text-muted-foreground hover:underline">
          ← Properties
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Import and export</h1>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Download</CardTitle>
            <CardDescription>
              The template contains the sample pilot inventory as example rows; replace them with
              your own. The export has every active property and unit, in the same format.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <a href="/api/v1/properties/import/template" download>
                <DownloadIcon aria-hidden="true" /> CSV template
              </a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="/api/v1/properties/export" download>
                <DownloadIcon aria-hidden="true" /> Export inventory
              </a>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Import</CardTitle>
            <CardDescription>
              Rows are matched by property and unit code: new ones are created, existing ones
              updated. Nothing is deleted or archived. The file is checked first and only imported
              if every row is valid.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CsvImport canWrite={canWrite} />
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
                <dt className="font-mono text-xs">{c}</dt>
                <dd className="text-muted-foreground">{d}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
