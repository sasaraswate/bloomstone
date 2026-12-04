import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AmenityList } from '@/components/properties/amenity-picker';
import {
  PhotosSection,
  PropertyActions,
  UnitsSection,
} from '@/components/properties/property-detail';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from '@/lib/format';
import { hasPermission } from '@/lib/me';
import { apiServer, apiServerOptional, getMe } from '@/lib/me.server';
import {
  describeHistory,
  type Amenity,
  type HistoryItem,
  type PropertyDetail,
} from '@/lib/properties';

export const metadata: Metadata = { title: 'Property' };

export default async function PropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const { id } = await params;
  const justCreated = (await searchParams).created === '1';
  const canWrite = hasPermission(me, 'properties.write');
  const [property, { items: amenities }, history] = await Promise.all([
    apiServerOptional<PropertyDetail>(`/properties/${encodeURIComponent(id)}`),
    apiServer<{ items: Amenity[] }>('/amenities'),
    canWrite
      ? apiServerOptional<{ items: HistoryItem[] }>(`/properties/${encodeURIComponent(id)}/history`)
      : Promise.resolve(null),
  ]);
  if (!property) notFound();

  const activeUnits = property.units.filter((u) => u.status !== 'archived').length;
  const address = [
    property.addressLine1,
    property.addressLine2,
    property.city,
    property.state,
    property.postalCode,
    property.countryCode,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link href="/properties" className="text-sm text-muted-foreground hover:underline">
            ← Properties
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{property.name}</h1>
            <span className="font-mono text-sm text-muted-foreground">{property.code}</span>
            {property.isDemo ? <Badge variant="warning">Demo data</Badge> : null}
            {property.status === 'archived' ? <Badge variant="outline">Archived</Badge> : null}
          </div>
          <p className="text-sm text-muted-foreground">{address}</p>
        </div>
        {canWrite ? <PropertyActions property={property} amenities={amenities} /> : null}
      </div>

      {justCreated ? (
        <Alert variant="success">
          Property created with {activeUnits} unit{activeUnits === 1 ? '' : 's'}.
        </Alert>
      ) : null}
      {property.status === 'archived' ? (
        <Alert>
          This property is archived: it is hidden from lists and cannot take bookings. Restore it to
          make changes.
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Check-in</dt>
                <dd>{property.checkInTime}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Check-out</dt>
                <dd>{property.checkOutTime}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Currency</dt>
                <dd>{property.currency}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Time zone</dt>
                <dd>{property.timeZone}</dd>
              </div>
              {property.latitude ? (
                <div className="col-span-2">
                  <dt className="text-muted-foreground">Coordinates</dt>
                  <dd className="tabular-nums">
                    {property.latitude}, {property.longitude}
                  </dd>
                </div>
              ) : null}
              <div className="col-span-2">
                <dt className="mb-1 text-muted-foreground">Amenities</dt>
                <dd>
                  <AmenityList amenities={amenities} keys={property.amenityKeys} />
                </dd>
              </div>
              {property.description ? (
                <div className="col-span-2">
                  <dt className="text-muted-foreground">Description</dt>
                  <dd className="whitespace-pre-line">{property.description}</dd>
                </div>
              ) : null}
              {property.houseRules ? (
                <div className="col-span-2">
                  <dt className="text-muted-foreground">House rules</dt>
                  <dd className="whitespace-pre-line">{property.houseRules}</dd>
                </div>
              ) : null}
            </dl>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Units ({activeUnits})</CardTitle>
            <CardDescription>
              Rentable units with their rate limits. Rates are nightly, in {property.currency}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <UnitsSection property={property} amenities={amenities} canWrite={canWrite} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Photos</CardTitle>
        </CardHeader>
        <CardContent>
          <PhotosSection property={property} canWrite={canWrite} />
        </CardContent>
      </Card>

      {history ? (
        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
            <CardDescription>
              Changes to this property, its units and photos (latest 100).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="divide-y text-sm">
              {history.items.map((h) => (
                <li key={h.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>{describeHistory(h)}</span>
                  <span className="text-muted-foreground">
                    {h.actorName ?? 'System'} · {formatDate(h.createdAt, property.timeZone)}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
