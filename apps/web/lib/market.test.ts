import { describe, expect, it } from 'vitest';
import { ageLabel, niceTicks, runs, tickLabel } from './market';

describe('market helpers', () => {
  it('labels capture age', () => {
    expect(ageLabel(null)).toBe('never');
    expect(ageLabel(0)).toBe('today');
    expect(ageLabel(1)).toBe('yesterday');
    expect(ageLabel(10)).toBe('10 days ago');
  });

  it('makes clean ticks that cover the data', () => {
    const t = niceTicks(4400, 9000);
    expect(t[0]).toBeLessThanOrEqual(4400);
    expect(t.at(-1)).toBeGreaterThanOrEqual(9000);
    expect(t).toEqual([4000, 5000, 6000, 7000, 8000, 9000]);
    expect(niceTicks(5000, 5000)).toEqual([4500, 5500]);
  });

  it('formats rupee ticks', () => {
    expect(tickLabel(4500)).toBe('₹4,500');
    expect(tickLabel(12000)).toBe('₹12K');
  });

  it('splits series at gaps', () => {
    expect(runs([1, 2, null, 3, null, null, 4, 5])).toEqual([[1, 2], [3], [4, 5]]);
    expect(runs([null, null])).toEqual([]);
  });
});
