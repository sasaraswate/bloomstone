import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth/auth-card';
import { WorkspaceForm } from '@/components/auth/workspace-form';
import { getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Set up your workspace' };

export default async function OnboardingPage() {
  const me = await getMe();
  if (!me) redirect('/login?next=/onboarding');
  const first = me.workspaces.length === 0;
  return (
    <AuthCard
      title={first ? 'Set up your workspace' : 'Create another workspace'}
      description={
        first
          ? `Hi ${me.user.name}. A workspace holds your properties, bookings and team. You can change these settings later.`
          : 'A separate business with its own properties, team and billing.'
      }
      footer={
        first ? undefined : (
          <Link className="text-primary underline-offset-4 hover:underline" href="/workspaces">
            Back to my workspaces
          </Link>
        )
      }
    >
      <WorkspaceForm mode="create" />
    </AuthCard>
  );
}
