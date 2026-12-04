import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';

export const metadata: Metadata = { title: 'Properties' };

export default function PropertiesPage() {
  return <ModulePlaceholder href="/properties" />;
}
