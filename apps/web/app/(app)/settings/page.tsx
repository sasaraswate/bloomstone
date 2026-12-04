import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { WorkspaceForm } from '@/components/auth/workspace-form';
import { LeaveWorkspace } from '@/components/settings/leave-workspace';
import { ProfileSection } from '@/components/settings/profile-section';
import { TeamSection } from '@/components/settings/team-section';
import type { Invitation, Member, Workspace } from '@/components/settings/types';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  // Next.js renders this page in parallel with the layout's redirect, so check here too
  // before calling tenant-scoped API routes.
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const canManage = hasPermission(me, 'members.manage');
  const [workspace, { members }, invitations] = await Promise.all([
    apiServer<Workspace>('/workspace'),
    apiServer<{ members: Member[] }>('/members'),
    canManage
      ? apiServer<{ invitations: Invitation[] }>('/invitations').then((r) => r.invitations)
      : Promise.resolve([] as Invitation[]),
  ]);
  const canEdit = hasPermission(me, 'workspace.update');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        {workspace.isDemo ? <Badge variant="warning">Demo workspace</Badge> : null}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Profile</h2>
          </CardTitle>
          <CardDescription>
            Your own account. Applies to every workspace you belong to.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileSection me={me} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Business</h2>
          </CardTitle>
          <CardDescription>
            {canEdit
              ? 'Defaults for this workspace. New properties start with these values.'
              : 'Only owners and admins can change these settings.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WorkspaceForm
            key={`${workspace.id}-${workspace.name}-${workspace.currency}-${workspace.timeZone}-${workspace.countryCode}`}
            mode="update"
            readOnly={!canEdit}
            initial={{
              name: workspace.name,
              countryCode: workspace.countryCode,
              currency: workspace.currency,
              timeZone: workspace.timeZone,
            }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Team</h2>
          </CardTitle>
          <CardDescription>Who can access {workspace.name}, and what they can do.</CardDescription>
        </CardHeader>
        <CardContent>
          <TeamSection me={me} members={members} invitations={invitations} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Leave workspace</h2>
          </CardTitle>
          <CardDescription>
            The last owner cannot leave; make someone else an owner first.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <LeaveWorkspace name={workspace.name} />
        </CardContent>
      </Card>
    </div>
  );
}
