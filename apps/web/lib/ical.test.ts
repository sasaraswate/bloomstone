import { describe, expect, it } from 'vitest';
import { feedSources, feedState, relativeTime, runSummary } from './ical';

const now = Date.parse('2026-12-07T10:00:00Z');
const ago = (min: number) => new Date(now - min * 60_000).toISOString();

describe('iCal helpers', () => {
  it('formats relative times', () => {
    expect(relativeTime(null, now)).toBe('never');
    expect(relativeTime(ago(0.2), now)).toBe('just now');
    expect(relativeTime(ago(5), now)).toBe('5 min ago');
    expect(relativeTime(ago(-90), now)).toBe('in 2 h');
    expect(relativeTime(ago(3 * 1440), now)).toBe('3 days ago');
  });

  it('describes feed health', () => {
    const ok = { status: 'active' as const, lastSuccessAt: ago(5), lastError: null, stale: false };
    expect(feedState(ok).label).toBe('Up to date');
    expect(feedState({ ...ok, stale: true }).label).toBe('Out of date');
    expect(feedState({ ...ok, lastError: 'x' }).label).toBe('Retrying');
    expect(feedState({ ...ok, status: 'error' }).label).toBe('Failing');
    expect(feedState({ ...ok, status: 'paused' }).label).toBe('Paused');
    expect(feedState({ ...ok, lastSuccessAt: null }).label).toBe('Not synced yet');
  });

  it('summarises runs and lists sources', () => {
    const base = {
      status: 'succeeded' as const,
      notModified: false,
      blocksCreated: 2,
      blocksUpdated: 0,
      blocksRemoved: 1,
      error: null,
    };
    expect(runSummary(base)).toBe('2 added, 1 removed');
    expect(runSummary({ ...base, blocksCreated: 0, blocksRemoved: 0 })).toBe('No changes');
    expect(runSummary({ ...base, status: 'failed', error: 'HTTP 404' })).toBe('HTTP 404');
    const ch = (key: string) => ({ key, name: key, kind: 'x' });
    expect(
      feedSources(['direct', 'manual', 'mock', 'airbnb', 'ical'].map(ch)).map((c) => c.key),
    ).toEqual(['airbnb', 'ical']);
  });
});
