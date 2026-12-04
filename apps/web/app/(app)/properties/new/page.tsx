import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SetupWizard } from '@/components/properties/setup-wizard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import type { Amenity, InventorySummary } from '@/lib/properties';

export const metadata: Metadata = { title: 'Add property' };

export default async function NewPropertyPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasPermission(me, 'properties.write')) redirect('/properties');
  const [workspace, { items: amenities }, summary] = await Promise.all([
    apiServer<{ countryCode: string; currency: string; timeZone: string }>('/workspace'),
    apiServer<{ items: Amenity[] }>('/amenities'),
    apiServer<InventorySummary>('/properties/summary'),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/properties" className="text-sm text-muted-foreground hover:underline">
          ← Properties
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Add a property</h1>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Guided setup</CardTitle>
          <CardDescription>
            Four short steps. Nothing is saved until you confirm on the last step.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SetupWizard
            defaults={{
              countryCode: workspace.countryCode,
              currency: workspace.currency,
              timeZone: workspace.timeZone,
            }}
            amenities={amenities}
            firstProperty={summary.properties.active + summary.properties.archived === 0}
          />
        </CardContent>
      </Card>
    </div>
  );
}
