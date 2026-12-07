/** Channel connector types and labels (all data comes from /api/v1/channels). */

export const CAPABILITIES = [
  'importReservations',
  'receiveWebhooks',
  'readAvailability',
  'writeAvailability',
  'readRates',
  'writeRates',
  'readRestrictions',
  'writeRestrictions',
  'messaging',
] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type Capabilities = Record<Capability, boolean>;

export const CAPABILITY_LABELS: Record<Capability, string> = {
  importReservations: 'Import reservations',
  receiveWebhooks: 'Booking webhooks',
  readAvailability: 'Read availability',
  writeAvailability: 'Write availability',
  readRates: 'Read rates',
  writeRates: 'Write rates',
  readRestrictions: 'Read restrictions',
  writeRestrictions: 'Write restrictions',
  messaging: 'Guest messaging',
};

export type IntegrationStatus =
  'available' | 'calendar_only' | 'dev_only' | 'awaiting_partner_approval';

export const STATUS_LABELS: Record<IntegrationStatus, string> = {
  available: 'Available',
  calendar_only: 'Calendar only',
  dev_only: 'Development only',
  awaiting_partner_approval: 'Needs partner approval',
};

export interface ChannelInfo {
  key: string;
  name: string;
  kind: 'direct' | 'manual' | 'ical' | 'ota_api' | 'mock';
  status: IntegrationStatus;
  capabilities: Capabilities;
  connectable: boolean;
  credentialFields: { key: string; label: string; kind: string; help: string }[];
  webhookSignature: 'hmac-sha256' | 'none';
  summary: string;
  docs: string;
}

export type AccountStatus = 'not_connected' | 'connected' | 'error' | 'disabled';

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  not_connected: 'Not connected',
  connected: 'Connected',
  error: 'Error',
  disabled: 'Disabled',
};

export interface Account {
  id: string;
  channelKey: string;
  channelName: string;
  displayName: string;
  status: AccountStatus;
  externalAccountId: string | null;
  hasCredentials: boolean;
  lastSyncedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  capabilities: Capabilities | null;
  createdAt: string;
}

export interface Overview {
  mockEnabled: boolean;
  channels: ChannelInfo[];
  accounts: (Account & {
    listings: number;
    mappedListings: number;
    pendingJobs: number;
    failedJobs7d: number;
  })[];
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'dead';

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Done',
  failed: 'Will retry',
  dead: 'Failed',
};

export interface Job {
  id: string;
  channelAccountId: string;
  accountName: string;
  jobType: string;
  label: string;
  status: JobStatus;
  trigger: string;
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  result: Record<string, unknown> | null;
  createdAt: string;
}

export interface JobLog {
  id: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  createdAt: string;
}

export interface AccountDetail {
  account: Account;
  channel: ChannelInfo;
  credentials: {
    key: string;
    label: string;
    kind: string;
    help: string;
    set: boolean;
    hint: string | null;
    updatedAt: string | null;
  }[];
  webhook: {
    url: string;
    signature: string;
    secretSet: boolean;
    secretSetAt: string | null;
  } | null;
  listings: {
    id: string;
    externalListingId: string;
    name: string | null;
    url: string | null;
    mapping: { unitId: string; syncAvailability: boolean; syncRates: boolean } | null;
  }[];
  units: { id: string; code: string; name: string; propertyName: string }[];
  jobs: Job[];
}

/** Sync actions and the capability each needs (null: always available once connected). */
export const ACTIONS: { type: string; label: string; needs: Capability | null }[] = [
  { type: 'test_connection', label: 'Test connection', needs: null },
  { type: 'import_listings', label: 'Import listings', needs: null },
  { type: 'import_reservations', label: 'Import reservations', needs: 'importReservations' },
  { type: 'push_availability', label: 'Send availability', needs: 'writeAvailability' },
  { type: 'push_rates', label: 'Send rates', needs: 'writeRates' },
  { type: 'push_restrictions', label: 'Send restrictions', needs: 'writeRestrictions' },
];

export const isActive = (s: JobStatus) => s === 'queued' || s === 'running' || s === 'failed';

export const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'never';

/** "3 nights sent", "1 new, 2 already imported" … from a job result. */
export function resultSummary(r: Record<string, unknown> | null): string {
  if (!r) return '';
  const n = (k: string) => (typeof r[k] === 'number' ? (r[k] as number) : null);
  if (r.ok === true) return 'Connection works';
  if (n('listings') !== null && n('created') !== null)
    return `${n('listings')} listings, ${n('created')} new`;
  if (n('seen') !== null) {
    const parts = [`${n('created')} new`];
    if (n('existing')) parts.push(`${n('existing')} already imported`);
    if (n('cancelled')) parts.push(`${n('cancelled')} cancelled`);
    if (n('unmapped')) parts.push(`${n('unmapped')} unmapped`);
    if (n('conflicts')) parts.push(`${n('conflicts')} need attention`);
    return parts.join(', ');
  }
  if (n('nights') !== null) return `${n('nights')} nights sent for ${n('listings')} listings`;
  return '';
}
