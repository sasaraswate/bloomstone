import { describe, expect, it } from 'vitest';
import { activeNavHref, NAV_ITEMS } from './nav';

describe('navigation', () => {
  it('has exactly the sections required by the playbook, in order', () => {
    expect(NAV_ITEMS.map((i) => i.label)).toEqual([
      'Dashboard',
      'Properties',
      'Bookings',
      'Calendar',
      'Housekeeping',
      'Channels',
      'Pricing',
      'Reports',
      'Settings',
    ]);
  });

  it('uses unique hrefs and icons', () => {
    expect(new Set(NAV_ITEMS.map((i) => i.href)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((i) => i.icon)).size).toBe(NAV_ITEMS.length);
  });

  it('marks the section active for exact and nested paths only', () => {
    expect(activeNavHref('/bookings')).toBe('/bookings');
    expect(activeNavHref('/bookings/123')).toBe('/bookings');
    expect(activeNavHref('/bookingsx')).toBeUndefined();
    expect(activeNavHref('/')).toBeUndefined();
  });
});
