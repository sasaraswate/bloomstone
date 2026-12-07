import { agodaAdapter } from './adapters/agoda/index.js';
import { airbnbAdapter } from './adapters/airbnb/index.js';
import { bookingComAdapter } from './adapters/booking-com/index.js';
import { expediaAdapter } from './adapters/expedia/index.js';
import { icalAdapter } from './adapters/ical/index.js';
import { makemytripAdapter } from './adapters/makemytrip/index.js';
import { mockAdapter } from './adapters/mock/index.js';
import {
  CAPABILITIES,
  NO_CAPABILITIES,
  type Capability,
  type ChannelAdapter,
  type ChannelDescriptor,
} from './adapters/types.js';

const bookingSource = (
  key: 'direct' | 'manual',
  name: string,
  summary: string,
): ChannelAdapter => ({
  key,
  name,
  kind: key,
  status: 'available',
  capabilities: { ...NO_CAPABILITIES },
  connectable: false,
  credentialFields: [],
  webhookSignature: 'none',
  summary,
  docs: 'docs/BOOKINGS.md',
});

/**
 * Every channel the product knows about, in display order. The capability flags here are the
 * single source of truth for the capability matrix; the `channels` table mirrors them and a
 * test fails if the two drift apart.
 */
export const ADAPTERS: readonly ChannelAdapter[] = [
  bookingSource('direct', 'Direct', 'Bookings taken directly (phone, walk-in, your website).'),
  bookingSource(
    'manual',
    'Manual entry',
    'Bookings typed in by staff, e.g. copied from an OTA extranet.',
  ),
  icalAdapter,
  airbnbAdapter,
  bookingComAdapter,
  agodaAdapter,
  makemytripAdapter,
  expediaAdapter,
  mockAdapter,
];

export function getAdapter(key: string): ChannelAdapter | undefined {
  return ADAPTERS.find((a) => a.key === key);
}

/** Public description (no functions) for the API and UI. */
export function describe(a: ChannelAdapter, mockEnabled: boolean): ChannelDescriptor {
  return {
    key: a.key,
    name: a.name,
    kind: a.kind,
    status: a.status,
    capabilities: { ...a.capabilities },
    connectable: a.connectable && (a.kind !== 'mock' || mockEnabled),
    credentialFields: a.credentialFields.map((f) => ({ ...f })),
    webhookSignature: a.webhookSignature,
    summary: a.summary,
    docs: a.docs,
  };
}

export const supports = (a: ChannelAdapter, c: Capability) => a.capabilities[c] === true;

/** Capabilities a channel declares, in matrix order. */
export const declared = (a: ChannelAdapter): Capability[] =>
  CAPABILITIES.filter((c) => a.capabilities[c]);
