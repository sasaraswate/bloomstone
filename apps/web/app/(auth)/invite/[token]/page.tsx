import type { Metadata } from 'next';
import Link from 'next/link';
import { AcceptInvitation } from '@/components/auth/accept-invitation';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { getInvitationPreview } from '@/lib/invitation.server';
import { ROLE_LABELS } from '@/lib/me';
import { getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Invitation' };

const STATE_MESSAGES = {
  expired: 'This invitation has expired. Ask the person who invited you for a new one.',
  revoked: 'This invitation was withdrawn.',
  used: 'This invitation has already been used.',
} as const;

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, me] = await Promise.all([getInvitationPreview(token), getMe()]);

  if (!invite) {
    return (
      <AuthCard title="Invitation not found">
        <Alert variant="error">
          This invitation link is not valid. Check that you copied the whole link.
        </Alert>
      </AuthCard>
    );
  }

  const here = `/invite/${token}`;
  const description = (
    <>
      You have been invited to <strong>{invite.workspaceName}</strong> as{' '}
      <strong>{ROLE_LABELS[invite.role]}</strong>.
    </>
  );

  if (invite.state !== 'open') {
    return (
      <AuthCard title={`Join ${invite.workspaceName}`} description={description}>
        <Alert variant="error">{STATE_MESSAGES[invite.state]}</Alert>
      </AuthCard>
    );
  }

  if (!me) {
    const next = encodeURIComponent(here);
    return (
      <AuthCard title={`Join ${invite.workspaceName}`} description={description}>
        <p className="text-sm text-muted-foreground">
          The invitation was sent to <strong className="text-foreground">{invite.email}</strong>.
          Create an account or sign in with that email to accept it.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild className="flex-1">
            <Link href={`/signup?next=${next}&email=${encodeURIComponent(invite.email)}`}>
              Create account
            </Link>
          </Button>
          <Button asChild variant="outline" className="flex-1">
            <Link href={`/login?next=${next}`}>Sign in</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  const mismatch = me.user.email.toLowerCase() !== invite.email.toLowerCase();
  return (
    <AuthCard title={`Join ${invite.workspaceName}`} description={description}>
      {mismatch ? (
        <Alert variant="error">
          You are signed in as {me.user.email}, but this invitation is for {invite.email}. Sign out
          and sign in with the invited email.
        </Alert>
      ) : (
        <AcceptInvitation token={token} workspaceName={invite.workspaceName} />
      )}
    </AuthCard>
  );
}
