/**
 * Channel connector contract (playbook Prompt 11, ADR 0005).
 *
 * Every channel is described by a ChannelAdapter. It declares exactly what it supports with
 * capability flags, and implements a method for each flag it sets. The contract test
 * (test/channels/adapters.contract.test.ts) fails if a flag and its method disagree, so the
 * capability matrix shown to users is always what the code can really do.
 *
 * OTA adapters (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia) are placeholders with no
 * capabilities and no methods until the provider grants partner API access and the adapter
 * is tested with authorised credentials. Nothing here may scrape a website, automate a
 * browser login or call an undocumented API.
 */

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

export const NO_CAPABILITIES: Capabilities = Object.fromEntries(
  CAPABILITIES.map((c) => [c, false]),
) as Capabilities;

/** Matches the channel_integration_status enum. */
export type IntegrationStatus =
  'available' | 'calendar_only' | 'dev_only' | 'awaiting_partner_approval';

/**
 * A secret the adapter needs. Deliberately no "password" kind: OTA passwords are never
 * requested or stored. Values are encrypted at rest and never returned by the API.
 */
export interface CredentialField {
  key: string;
  label: string;
  kind: 'api_key' | 'access_token';
  help: string;
}

export interface ChannelDescriptor {
  key: string;
  name: string;
  kind: 'direct' | 'manual' | 'ical' | 'ota_api' | 'mock';
  status: IntegrationStatus;
  capabilities: Capabilities;
  /** Whether a workspace can create a connection on the Channels page. */
  connectable: boolean;
  credentialFields: CredentialField[];
  /** How inbound webhooks are authenticated; 'none' when webhooks are not supported. */
  webhookSignature: 'hmac-sha256' | 'none';
  /** One line shown under the channel name. */
  summary: string;
  /** Repository path of the adapter's documentation. */
  docs: string;
}

// ------------------------------------------------------------------ normalised data

export interface AdapterContext {
  accountId: string;
  externalAccountId: string | null;
  /** Decrypted credential values by field key. Never logged. */
  credentials: Record<string, string>;
  /** 1 for the first try of a job, 2 for the first retry, ... */
  attempt: number;
  /** Today in the workspace time zone (YYYY-MM-DD). */
  today: string;
}

export interface ExternalListing {
  externalId: string;
  name: string;
  url?: string | null;
}

export interface ExternalReservation {
  externalId: string;
  listingExternalId: string;
  status: 'confirmed' | 'cancelled';
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guestName: string;
  /** Total the guest pays, decimal string, in `currency`. */
  total: string | null;
  currency: string;
}

export interface AvailabilityDay {
  date: string;
  available: boolean;
}

export interface RateDay {
  date: string;
  amount: string;
  currency: string;
}

export interface RestrictionDay {
  date: string;
  minStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
}

export interface WriteResult {
  accepted: number;
}

export interface WebhookEvent {
  eventId: string;
  type: 'reservation.created' | 'reservation.modified' | 'reservation.cancelled' | 'other';
  reservation: ExternalReservation | null;
}

export interface OutboundMessage {
  reservationExternalId: string;
  body: string;
}

/**
 * Errors adapters throw. `temporary` and `rate_limited` are retried with backoff; the
 * others stop the job at once and put the connection in "error".
 */
export class AdapterError extends Error {
  constructor(
    readonly code: 'auth' | 'rate_limited' | 'temporary' | 'permanent' | 'not_supported',
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AdapterError';
  }

  get retryable() {
    return this.code === 'temporary' || this.code === 'rate_limited';
  }
}

export interface ChannelAdapter extends ChannelDescriptor {
  testConnection?(ctx: AdapterContext): Promise<{ ok: true; externalAccountId: string | null }>;
  listListings?(ctx: AdapterContext): Promise<ExternalListing[]>;
  importReservations?(ctx: AdapterContext, q: { from: string }): Promise<ExternalReservation[]>;
  readAvailability?(
    ctx: AdapterContext,
    listingId: string,
    q: { from: string; to: string },
  ): Promise<AvailabilityDay[]>;
  writeAvailability?(
    ctx: AdapterContext,
    listingId: string,
    days: AvailabilityDay[],
  ): Promise<WriteResult>;
  readRates?(
    ctx: AdapterContext,
    listingId: string,
    q: { from: string; to: string },
  ): Promise<RateDay[]>;
  writeRates?(ctx: AdapterContext, listingId: string, days: RateDay[]): Promise<WriteResult>;
  readRestrictions?(
    ctx: AdapterContext,
    listingId: string,
    q: { from: string; to: string },
  ): Promise<RestrictionDay[]>;
  writeRestrictions?(
    ctx: AdapterContext,
    listingId: string,
    days: RestrictionDay[],
  ): Promise<WriteResult>;
  sendMessage?(ctx: AdapterContext, message: OutboundMessage): Promise<{ externalId: string }>;
  /** Verifies the raw request body against the signing secret. Must be constant-time. */
  verifyWebhook?(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
    secret: string,
  ): boolean;
  parseWebhook?(rawBody: Buffer, headers: Record<string, string | undefined>): WebhookEvent;
}

/** The method each capability requires. */
export const CAPABILITY_METHODS: Record<Capability, (keyof ChannelAdapter)[]> = {
  importReservations: ['importReservations'],
  receiveWebhooks: ['verifyWebhook', 'parseWebhook'],
  readAvailability: ['readAvailability'],
  writeAvailability: ['writeAvailability'],
  readRates: ['readRates'],
  writeRates: ['writeRates'],
  readRestrictions: ['readRestrictions'],
  writeRestrictions: ['writeRestrictions'],
  messaging: ['sendMessage'],
};
