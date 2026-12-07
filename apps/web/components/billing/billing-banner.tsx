import Link from 'next/link';
import { Alert } from '@/components/ui/alert';
import { standingNotice } from '@/lib/billing';
import { hasPermission, type Me } from '@/lib/me';

/** App-wide notice about the trial, a failed payment or read-only mode. */
export function BillingBanner({ me }: { me: Me }) {
  const standing = me.currentWorkspace?.billing?.standing;
  if (!standing) return null;
  const notice = standingNotice(standing);
  if (!notice) return null;
  const canSee = hasPermission(me, 'billing.read');
  return (
    <Alert variant={notice.tone} className="mb-6">
      <p className="font-medium">{notice.title}</p>
      <p>
        {notice.text}{' '}
        {canSee ? (
          <Link href="/settings/billing" className="font-medium underline">
            Go to billing
          </Link>
        ) : (
          'Ask the workspace owner to update billing.'
        )}
      </p>
    </Alert>
  );
}
