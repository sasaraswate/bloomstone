'use client';

import { LogOutIcon, ShieldIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FeedbackButton } from '@/components/feedback/feedback-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';
import { ROLE_LABELS, type Me } from '@/lib/me';

export function UserMenu({ me }: { me: Me }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    await authClient.signOut();
    router.replace('/login');
    router.refresh();
  }

  return (
    <div className="flex items-center gap-2">
      <div className="hidden min-w-0 flex-col items-end text-right sm:flex">
        <span className="max-w-48 truncate text-sm font-medium">{me.user.name}</span>
        {me.currentWorkspace ? (
          <Badge variant="outline" className="text-[10px]">
            {ROLE_LABELS[me.currentWorkspace.role]}
          </Badge>
        ) : null}
      </div>
      {me.currentWorkspace ? <FeedbackButton /> : null}
      {me.isPlatformAdmin ? (
        <Button asChild variant="ghost" size="sm" aria-label="Super-admin">
          <Link href="/admin">
            <ShieldIcon aria-hidden="true" />
            <span className="hidden md:inline">Admin</span>
          </Link>
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" onClick={signOut} disabled={pending} aria-label="Sign out">
        <LogOutIcon aria-hidden="true" />
        <span className="hidden md:inline">Sign out</span>
      </Button>
    </div>
  );
}
