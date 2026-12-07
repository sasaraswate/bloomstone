import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AdminHeader } from '@/components/admin/admin-header';
import { PlansEditor } from '@/components/admin/plans-editor';
import type { AdminPlan } from '@/lib/billing';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Super-admin: plans' };

export default async function AdminPlansPage() {
  const me = await getMe();
  if (!me?.isPlatformAdmin) notFound();
  const data = await apiServer<{
    items: AdminPlan[];
    provider: { key: string; mode: string } | null;
  }>('/platform/plans');
  return (
    <>
      <AdminHeader
        title="Plans"
        active="/admin/plans"
        text="The plan catalogue: limits, features, prices and payment-provider plan ids. The three plans are initial examples."
      />
      <PlansEditor plans={data.items} provider={data.provider} />
    </>
  );
}
