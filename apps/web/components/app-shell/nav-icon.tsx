import {
  BarChart3Icon,
  BedDoubleIcon,
  Building2Icon,
  CalendarDaysIcon,
  LayoutDashboardIcon,
  ReceiptIcon,
  SettingsIcon,
  SprayCanIcon,
  TagIcon,
  WaypointsIcon,
  type LucideIcon,
} from 'lucide-react';
import type { NavItem } from '@/lib/nav';

const ICONS: Record<NavItem['icon'], LucideIcon> = {
  dashboard: LayoutDashboardIcon,
  properties: Building2Icon,
  bookings: BedDoubleIcon,
  calendar: CalendarDaysIcon,
  housekeeping: SprayCanIcon,
  channels: WaypointsIcon,
  pricing: TagIcon,
  reports: BarChart3Icon,
  expenses: ReceiptIcon,
  settings: SettingsIcon,
};

export function NavIcon({ name, className }: { name: NavItem['icon']; className?: string }) {
  const Icon = ICONS[name];
  return <Icon className={className} aria-hidden="true" />;
}
