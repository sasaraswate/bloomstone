import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell/app-shell';
import { getMe } from '@/lib/me.server';

// Every page in the app depends on who is signed in.
export const dynamic = 'force-dynamic';

/**
 * Route guard for the signed-in app. This only decides what to render; the API enforces
 * authentication, membership and permissions on every request regardless.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/login');
  if (!me.currentWorkspace) redirect(me.workspaces.length === 0 ? '/onboarding' : '/workspaces');
  return <AppShell me={me}>{children}</AppShell>;
}
