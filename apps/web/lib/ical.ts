/** iCal calendar links (Prompt 8): types and display helpers. Calendar-only, not an OTA API. */
import type { BadgeVariant, Channel } from './bookings';

export const POLL_INTERVALS = [
  [15, 'Every 15 minutes'],
  [30, 'Every 30 minutes'],
  [60, 'Every hour'],
  [180, 'Every 3 hours'],
  [360, 'Every 6 hours'],
] as const;

export interface ImportFeed {
  id: string;
  unitId: string;
  unitCode: string;
  unitName: string;
  propertyId: string;
  propertyName: string;
  label: string;
  sourceKey: string | null;
  sourceName: string | null;
  urlHost: string | null;
  status: 'active' | 'paused' | 'error' | 'revoked';
  pollIntervalMinutes: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  lastHttpStatus: number | null;
  consecutiveFailures: number;
  upcomingBlocks: number;
  stale: boolean;
  createdAt: string;
}

export interface ExportFeed {
  id: string;
  unitId: string;
  unitCode: string;
  unitName: string;
  propertyId: string;
  propertyName: string;
  label: string;
  sourceKey: string | null;
  sourceName: string | null;
  status: string;
  createdAt: string;
  lastFetchedAt: string | null;
}

export interface FeedList {
  imports: ImportFeed[];
  exports: ExportFeed[];
}

export interface SyncChange {
  action: 'created' | 'updated' | 'removed';
  uid: string;
  startDate: string;
  endDate: string;
}

export interface SyncRun {
  id: string;
  status: 'running' | 'succeeded' | 'failed';
  trigger: 'manual' | 'scheduled';
  startedAt: string;
  finishedAt: string | null;
  httpStatus: number | null;
  notModified: boolean;
  eventsSeen: number;
  eventsSkipped: number;
  blocksCreated: number;
  blocksUpdated: number;
  blocksRemoved: number;
  error: string | null;
  changes: SyncChange[] | null;
}

/** Sources a calendar can come from / go to: the OTAs plus "other site (iCal)". */
export function feedSources(channels: Channel[]): Channel[] {
  return channels.filter((c) => !['direct', 'manual', 'mock'].includes(c.key));
}

/** "just now", "5 min ago", "in 2 h", "3 days ago" (coarse on purpose). */
export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const min = Math.round(abs / 60_000);
  let text: string;
  if (min < 1) return diff >= 0 ? 'in under a minute' : 'just now';
  if (min < 60) text = `${min} min`;
  else if (min < 48 * 60) text = `${Math.round(min / 60)} h`;
  else text = `${Math.round(min / 1440)} days`;
  return diff >= 0 ? `in ${text}` : `${text} ago`;
}

/** Badge for an import feed's health. */
export function feedState(
  f: Pick<ImportFeed, 'status' | 'lastSuccessAt' | 'lastError' | 'stale'>,
): {
  label: string;
  variant: BadgeVariant;
} {
  if (f.status === 'paused') return { label: 'Paused', variant: 'outline' };
  if (f.status === 'error') return { label: 'Failing', variant: 'destructive' };
  if (!f.lastSuccessAt)
    return {
      label: f.lastError ? 'Failing' : 'Not synced yet',
      variant: f.lastError ? 'destructive' : 'outline',
    };
  if (f.lastError) return { label: 'Retrying', variant: 'warning' };
  if (f.stale) return { label: 'Out of date', variant: 'warning' };
  return { label: 'Up to date', variant: 'success' };
}

/** One-line summary of a sync run. */
export function runSummary(
  r: Pick<
    SyncRun,
    'status' | 'notModified' | 'blocksCreated' | 'blocksUpdated' | 'blocksRemoved' | 'error'
  >,
): string {
  if (r.status === 'running') return 'Running…';
  if (r.status === 'failed') return r.error ?? 'Failed';
  if (r.notModified) return 'No changes (calendar not modified)';
  const parts = [
    r.blocksCreated ? `${r.blocksCreated} added` : '',
    r.blocksUpdated ? `${r.blocksUpdated} changed` : '',
    r.blocksRemoved ? `${r.blocksRemoved} removed` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'No changes';
}
