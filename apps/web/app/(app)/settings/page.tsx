import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { WorkspaceForm } from '@/components/auth/workspace-form';
import { EmailSection, type EmailSettingsResponse } from '@/components/settings/email-section';
import { LeaveWorkspace } from '@/components/settings/leave-workspace';
import { ProfileSection } from '@/components/settings/profile-section';
import { TeamSection } from '@/components/settings/team-section';
import type { Invitation, Member, Workspace } from '@/components/settings/types';
import { SectionTabs } from '@/components/reports/section-tabs';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FEEDBACK_STATUS_LABELS, KIND_LABELS, type AdminFeedback } from '@/lib/feedback';
import { hasPermission } from '@/lib/me';
import { apiServer, getMe } from '@/lib/me.server';
import { SETTINGS_TABS } from '@/lib/settings';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  // Next.js renders this page in parallel with the layout's redirect, so check here too
  // before calling tenant-scoped API routes.
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const canManage = hasPermission(me, 'members.manage');
  const canEdit = hasPermission(me, 'workspace.update');
  const canReadFeedback = hasPermission(me, 'feedback.read');
  const [workspace, { members }, invitations, email, feedback] = await Promise.all([
    apiServer<Workspace>('/workspace'),
    apiServer<{ members: Member[] }>('/members'),
    canManage
      ? apiServer<{ invitations: Invitation[] }>('/invitations').then((r) => r.invitations)
      : Promise.resolve([] as Invitation[]),
    canEdit ? apiServer<EmailSettingsResponse>('/email-settings') : Promise.resolve(null),
    canReadFeedback
      ? apiServer<{ items: (AdminFeedback & { from: string })[] }>('/feedback?limit=20').then(
          (r) => r.items,
        )
      : Promise.resolve([]),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        {workspace.isDemo ? <Badge variant="warning">Demo workspace</Badge> : null}
      </div>
      {hasPermission(me, 'billing.read') ? (
        <SectionTabs label="Settings sections" tabs={SETTINGS_TABS} active="/settings" />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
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
          <CardTitle>Business</CardTitle>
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
          <CardTitle>Team</CardTitle>
          <CardDescription>Who can access {workspace.name}, and what they can do.</CardDescription>
        </CardHeader>
        <CardContent>
          <TeamSection me={me} members={members} invitations={invitations} />
        </CardContent>
      </Card>

      {email ? (
        <Card>
          <CardHeader>
            <CardTitle>Email</CardTitle>
            <CardDescription>
              Send workspace emails (such as team invitations) from your own account: Gmail, Google
              Workspace, Outlook, Zoho or any SMTP server.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmailSection initial={email} myEmail={me.user.email} />
          </CardContent>
        </Card>
      ) : null}

      {canReadFeedback && feedback.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Feedback sent</CardTitle>
            <CardDescription>
              What your team sent with the Feedback button, and the Bloomstone team&apos;s reply.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y text-sm">
              {feedback.map((f) => (
                <li key={f.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{KIND_LABELS[f.kind]}</Badge>
                    <Badge variant={f.status === 'new' ? 'primary' : 'outline'}>
                      {FEEDBACK_STATUS_LABELS[f.status]}
                    </Badge>
                    <span className="text-muted-foreground">
                      {f.from} ·{' '}
                      {new Date(f.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap">{f.message}</p>
                  {f.teamNote ? (
                    <p className="text-muted-foreground">Bloomstone: {f.teamNote}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Leave workspace</CardTitle>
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
