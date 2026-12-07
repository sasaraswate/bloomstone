import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { BillingManager } from '@/components/billing/billing-manager';
import { SectionTabs } from '@/components/reports/section-tabs';
import { Alert } from '@/components/ui/alert';
import type { BillingOverview } from '@/lib/billing';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { SETTINGS_TABS } from '@/lib/settings';

export const metadata: Metadata = { title: 'Billing' };

export default async function BillingPage() {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  if (!hasPermission(me, 'billing.read')) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <Alert>Billing is available to the workspace owner and admins.</Alert>
      </div>
    );
  }
  const data = await apiServer<BillingOverview>('/billing');
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-muted-foreground">
          Plan, usage and payments for {me.currentWorkspace.name}.
        </p>
      </div>
      <SectionTabs label="Settings sections" tabs={SETTINGS_TABS} active="/settings/billing" />
      <BillingManager data={data} canManage={hasPermission(me, 'billing.manage')} />
    </div>
  );
}
