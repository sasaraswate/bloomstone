import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { getMe } from '@/lib/me.server';

/** Super-admin area. Hidden (404) for everyone else; the API enforces it regardless. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (!me?.isPlatformAdmin) notFound();
  return <div className="flex flex-col gap-6">{children}</div>;
}
