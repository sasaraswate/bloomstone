/**
 * Primary navigation (playbook Prompt 2). `prompt` is the playbook milestone that builds
 * the section; pages show it so nobody mistakes a placeholder for a working feature.
 */
export interface NavItem {
  label: string;
  href: string;
  icon:
    | 'dashboard'
    | 'properties'
    | 'bookings'
    | 'calendar'
    | 'housekeeping'
    | 'channels'
    | 'pricing'
    | 'reports'
    | 'expenses'
    | 'settings';
  summary: string;
  prompt: number;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    label: 'Dashboard',
    href: '/dashboard',
    icon: 'dashboard',
    summary: 'Today at a glance: arrivals, departures, tasks and sync health.',
    prompt: 5,
  },
  {
    label: 'Properties',
    href: '/properties',
    icon: 'properties',
    summary: 'Properties, rentable units, amenities and rates.',
    prompt: 5,
  },
  {
    label: 'Bookings',
    href: '/bookings',
    icon: 'bookings',
    summary: 'Reservations, guests, payments and booking history.',
    prompt: 6,
  },
  {
    label: 'Calendar',
    href: '/calendar',
    icon: 'calendar',
    summary: 'Central availability calendar, blocks and conflict warnings.',
    prompt: 7,
  },
  {
    label: 'Housekeeping',
    href: '/housekeeping',
    icon: 'housekeeping',
    summary: 'Checkout cleans from bookings, manual tasks and maintenance requests.',
    prompt: 12,
  },
  {
    label: 'Channels',
    href: '/channels',
    icon: 'channels',
    summary: 'iCal feeds (calendar-only) and channel connections.',
    prompt: 8,
  },
  {
    label: 'Pricing',
    href: '/pricing',
    icon: 'pricing',
    summary: 'Rule-based price recommendations, overrides and market data.',
    prompt: 9,
  },
  {
    label: 'Expenses',
    href: '/expenses',
    icon: 'expenses',
    summary: 'Record property expenses. Staff see their own; owners, admins and managers see all.',
    prompt: 12,
  },
  {
    label: 'Reports',
    href: '/reports',
    icon: 'reports',
    summary: 'Revenue, occupancy, ADR, RevPAR, expenses and profit.',
    prompt: 12,
  },
  {
    label: 'Settings',
    href: '/settings',
    icon: 'settings',
    summary: 'Workspace, team, roles and subscription.',
    prompt: 4,
  },
];

/** Active nav item for a path: exact match or a nested route under it. */
export function activeNavHref(pathname: string): string | undefined {
  return NAV_ITEMS.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))?.href;
}
