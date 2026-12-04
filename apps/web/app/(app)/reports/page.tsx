import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';

export const metadata: Metadata = { title: 'Reports' };

export default function ReportsPage() {
  return <ModulePlaceholder href="/reports" />;
}
