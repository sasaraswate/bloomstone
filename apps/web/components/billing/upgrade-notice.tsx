import { SparklesIcon } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FEATURE_LABELS } from '@/lib/billing';
import { hasPermission, type FeatureKey, type Me } from '@/lib/me';

/** Shown instead of a feature the workspace's plan does not include. */
export function UpgradeNotice({ me, feature }: { me: Me; feature: FeatureKey }) {
  const plan = me.currentWorkspace?.billing?.planName ?? 'current';
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 pt-6">
        <div className="flex items-center gap-2 font-medium">
          <SparklesIcon className="size-4 text-primary" aria-hidden="true" />
          {FEATURE_LABELS[feature]} is not included in the {plan} plan
        </div>
        <p className="text-sm text-muted-foreground">
          Your data is not affected. Move to a plan that includes it to use this page.
        </p>
        {hasPermission(me, 'billing.read') ? (
          <Button asChild size="sm">
            <Link href="/settings/billing">Compare plans</Link>
          </Button>
        ) : (
          <p className="text-sm">Ask the workspace owner to change the plan.</p>
        )}
      </CardContent>
    </Card>
  );
}
