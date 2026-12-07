import { describe, expect, it } from 'vitest';
import { ACTIONS, CAPABILITIES, CAPABILITY_LABELS, isActive, resultSummary } from './channels';

describe('channel helpers', () => {
  it('labels every capability', () => {
    expect(CAPABILITIES.every((c) => CAPABILITY_LABELS[c])).toBe(true);
    expect(ACTIONS.every((a) => a.needs === null || CAPABILITIES.includes(a.needs))).toBe(true);
  });

  it('summarises job results', () => {
    expect(resultSummary(null)).toBe('');
    expect(resultSummary({ ok: true })).toBe('Connection works');
    expect(resultSummary({ listings: 3, created: 1 })).toBe('3 listings, 1 new');
    expect(
      resultSummary({ seen: 4, created: 1, existing: 0, cancelled: 0, unmapped: 1, conflicts: 1 }),
    ).toBe('1 new, 1 unmapped, 1 need attention');
    expect(resultSummary({ listings: 2, nights: 360 })).toBe('360 nights sent for 2 listings');
  });

  it('treats queued, running and retrying jobs as active', () => {
    expect(['queued', 'running', 'failed'].every((s) => isActive(s as never))).toBe(true);
    expect(isActive('succeeded')).toBe(false);
    expect(isActive('dead')).toBe(false);
  });
});
