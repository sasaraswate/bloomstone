import { ArrowLeftIcon } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConnectionManager } from '@/components/channels/connection-manager';
import type { AccountDetail } from '@/lib/channels';
import { hasPermission } from '@/lib/me';
import { apiServerOptional, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Channel connection' };

export default async function ChannelConnectionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await getMe();
  if (!me?.currentWorkspace) redirect('/login');
  const { id } = await params;
  const data = await apiServerOptional<AccountDetail>(`/channels/accounts/${id}`);
  if (!data) notFound();

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <Link
          href="/channels"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Channels
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{data.account.displayName}</h1>
        <p className="text-sm text-muted-foreground">
          {data.channel.name}
          {data.account.externalAccountId ? ` · account ${data.account.externalAccountId}` : ''}
        </p>
      </div>
      <ConnectionManager data={data} canManage={hasPermission(me, 'channels.manage')} />
    </div>
  );
}
