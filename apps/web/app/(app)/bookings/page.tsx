import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';

export const metadata: Metadata = { title: 'Bookings' };

export default function BookingsPage() {
  return <ModulePlaceholder href="/bookings" />;
}
