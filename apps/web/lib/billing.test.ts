import { describe, expect, it } from 'vitest';
import { limitText, overLimits, standingNotice, usagePercent, type Plan } from './billing';
import { hasFeature, isReadOnly, type Me, type Standing } from './me';

const standing = (over: Partial<Standing>): Standing => ({
  status: 'trialing',
  effectiveStatus: 'trialing',
  access: 'full',
  reason: 'trial',
  until: '2026-12-20T00:00:00Z',
  daysLeft: 13,
  ...over,
});

describe('billing helpers', () => {
  it('formats limits and usage', () => {
    expect(limitText(null)).toBe('Unlimited');
    expect(limitText(5)).toBe('5');
    expect(usagePercent(4, 5)).toBe(80);
    expect(usagePercent(9, 5)).toBe(100);
    expect(usagePercent(3, null)).toBeNull();
  });

  it('lists what blocks a downgrade', () => {
    const plan = { name: 'Starter', limits: { properties: 5, units: null, users: 3 } } as Plan;
    expect(overLimits(plan, { properties: 6, units: 40, users: 3 })).toEqual([
      '6 properties in use, Starter allows 5',
    ]);
  });

  it('says nothing for a long trial or a paid plan, and warns near the end', () => {
    expect(standingNotice(standing({}))).toBeNull();
    expect(standingNotice(standing({}), { always: true })?.tone).toBe('info');
    expect(standingNotice(standing({ daysLeft: 2 }))).toMatchObject({
      tone: 'warning',
      title: 'Free trial ends in 2 days',
    });
    expect(standingNotice(standing({ reason: 'paid', status: 'active' }))).toBeNull();
  });

  it('explains grace and read-only states', () => {
    expect(standingNotice(standing({ reason: 'grace', status: 'past_due' }))?.tone).toBe('warning');
    const ro = standingNotice(standing({ reason: 'trial_ended', access: 'read_only' }));
    expect(ro).toMatchObject({ tone: 'error', title: 'Workspace is read-only' });
    expect(ro!.text).toMatch(/nothing is deleted/);
    expect(standingNotice(standing({ reason: 'cancelled', access: 'full' }))?.tone).toBe('info');
    expect(standingNotice(standing({ reason: 'cancelled', access: 'read_only' }))?.tone).toBe(
      'error',
    );
  });

  it('reads plan features and read-only state from /me', () => {
    const me = (billing: unknown) => ({ currentWorkspace: { billing } }) as unknown as Me;
    const features = { market_intelligence: false, channel_manager: true };
    const b = { planCode: 'starter', planName: 'Starter', features, standing: standing({}) };
    expect(hasFeature(me(b), 'market_intelligence')).toBe(false);
    expect(hasFeature(me(b), 'channel_manager')).toBe(true);
    expect(hasFeature(me({ ...b, planCode: null }), 'market_intelligence')).toBe(true);
    expect(hasFeature(me(null), 'market_intelligence')).toBe(true);
    expect(isReadOnly(me(b))).toBe(false);
    expect(isReadOnly(me({ ...b, standing: standing({ access: 'read_only' }) }))).toBe(true);
  });
});
