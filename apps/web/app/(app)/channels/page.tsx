import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';

export const metadata: Metadata = { title: 'Channels' };

export default function ChannelsPage() {
  return <ModulePlaceholder href="/channels" />;
}
