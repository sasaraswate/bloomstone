import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth/auth-card';
import { WorkspaceChooser } from '@/components/auth/workspace-chooser';
import { getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Choose a workspace' };

export default async function WorkspacesPage() {
  const me = await getMe();
  if (!me) redirect('/login?next=/workspaces');
  if (me.workspaces.length === 0) redirect('/onboarding');
  return (
    <AuthCard
      title="Choose a workspace"
      description="You belong to more than one business."
      footer={
        <Link className="text-primary underline-offset-4 hover:underline" href="/onboarding">
          Create a new workspace
        </Link>
      }
    >
      <WorkspaceChooser workspaces={me.workspaces} />
    </AuthCard>
  );
}
