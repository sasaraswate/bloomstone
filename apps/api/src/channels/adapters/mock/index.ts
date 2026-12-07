import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  AdapterError,
  type AdapterContext,
  type AvailabilityDay,
  type ChannelAdapter,
  type ExternalReservation,
  type RateDay,
  type RestrictionDay,
  type WebhookEvent,
} from '../types.js';

/**
 * Mock connector for development and tests (never offered in production). It behaves like a
 * well-documented channel API so the whole pipeline (credentials, listing mapping, the sync
 * queue, retries, webhooks, idempotency) can be exercised without any real OTA.
 *
 * API keys (any value starting with "mock_" works):
 *   mock_fail_auth   → every call fails with an authentication error (not retried)
 *   mock_flaky       → the first try of each job fails temporarily, the retry succeeds
 *   mock_down        → every call fails temporarily (retried until the job is dead)
 *
 * Data is deterministic per account: three listings and a few reservations relative to
 * today. Written availability/rates/restrictions are kept in memory so they can be read back.
 *
 * Webhooks: JSON body, header `X-Mock-Signature: sha256=<hex HMAC-SHA256 of the raw body>`
 * keyed with the account's webhook signing secret.
 */

const store = new Map<string, Map<string, unknown>>();
const remember = (
  ctx: AdapterContext,
  kind: string,
  listingId: string,
  days: { date: string }[],
) => {
  const k = `${ctx.accountId}:${kind}:${listingId}`;
  const m = (store.get(k) as Map<string, unknown> | undefined) ?? new Map<string, unknown>();
  for (const d of days) m.set(d.date, d);
  store.set(k, m as Map<string, unknown>);
  return { accepted: days.length };
};
const recall = <T extends { date: string }>(
  ctx: AdapterContext,
  kind: string,
  listingId: string,
  q: { from: string; to: string },
): T[] =>
  [
    ...(
      (store.get(`${ctx.accountId}:${kind}:${listingId}`) as Map<string, T>) ?? new Map()
    ).values(),
  ]
    .filter((d) => d.date >= q.from && d.date < q.to)
    .sort((a, b) => a.date.localeCompare(b.date));

function gate(ctx: AdapterContext) {
  const key = ctx.credentials.apiKey;
  if (!key || !key.startsWith('mock_')) {
    throw new AdapterError('auth', 'The mock API key must start with "mock_"');
  }
  if (key === 'mock_fail_auth') throw new AdapterError('auth', 'Mock: API key rejected');
  if (key === 'mock_down') throw new AdapterError('temporary', 'Mock: service unavailable');
  if (key === 'mock_flaky' && ctx.attempt < 2) {
    throw new AdapterError('temporary', 'Mock: temporary error (succeeds on retry)', 1);
  }
}

const shortId = (accountId: string) => accountId.replace(/-/g, '').slice(0, 8).toUpperCase();
const listingIds = (ctx: AdapterContext) =>
  [1, 2, 3].map((n) => `MOCK-${shortId(ctx.accountId)}-${n}`);

const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function checkDays(days: { date: string }[]) {
  if (days.length > 500) throw new AdapterError('permanent', 'Mock: at most 500 days per call');
  for (const d of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
      throw new AdapterError('permanent', `Mock: bad date ${d.date}`);
    }
  }
}

const SIGNATURE_HEADER = 'x-mock-signature';

export function signMockWebhook(rawBody: string | Buffer, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

export const mockAdapter: ChannelAdapter = {
  key: 'mock',
  name: 'Mock connector (development only)',
  kind: 'mock',
  status: 'dev_only',
  capabilities: {
    importReservations: true,
    receiveWebhooks: true,
    readAvailability: true,
    writeAvailability: true,
    readRates: true,
    writeRates: true,
    readRestrictions: true,
    writeRestrictions: true,
    messaging: true,
  },
  connectable: true,
  credentialFields: [
    {
      key: 'apiKey',
      label: 'Mock API key',
      kind: 'api_key',
      help: 'Any value starting with mock_ (mock_flaky, mock_down and mock_fail_auth simulate errors).',
    },
  ],
  webhookSignature: 'hmac-sha256',
  summary: 'Fake channel for development and testing. Not a real OTA; disabled in production.',
  docs: 'apps/api/src/channels/adapters/mock/README.md',

  async testConnection(ctx) {
    gate(ctx);
    return { ok: true, externalAccountId: `mock-account-${shortId(ctx.accountId)}` };
  },

  async listListings(ctx) {
    gate(ctx);
    return listingIds(ctx).map((externalId, i) => ({
      externalId,
      name: `Mock listing ${i + 1}`,
      url: null,
    }));
  },

  async importReservations(ctx, q) {
    gate(ctx);
    const out: ExternalReservation[] = [];
    listingIds(ctx).forEach((listingExternalId, i) => {
      const checkIn = addDays(ctx.today, 7 + i * 5);
      out.push({
        externalId: `${listingExternalId}-R1`,
        listingExternalId,
        status: 'confirmed',
        checkIn,
        checkOut: addDays(checkIn, 2),
        adults: 2,
        children: 0,
        guestName: `Mock Guest ${i + 1}`,
        total: (5000 + i * 1000).toFixed(2),
        currency: 'INR',
      });
    });
    // One cancellation, so cancellation handling is exercised too.
    out.push({
      externalId: `${listingIds(ctx)[0]}-R0`,
      listingExternalId: listingIds(ctx)[0]!,
      status: 'cancelled',
      checkIn: addDays(ctx.today, 30),
      checkOut: addDays(ctx.today, 32),
      adults: 1,
      children: 0,
      guestName: 'Mock Cancelled Guest',
      total: null,
      currency: 'INR',
    });
    return out.filter((r) => r.checkOut > q.from);
  },

  async readAvailability(ctx, listingId, q) {
    gate(ctx);
    return recall<AvailabilityDay>(ctx, 'availability', listingId, q);
  },
  async writeAvailability(ctx, listingId, days) {
    gate(ctx);
    checkDays(days);
    return remember(ctx, 'availability', listingId, days);
  },
  async readRates(ctx, listingId, q) {
    gate(ctx);
    return recall<RateDay>(ctx, 'rates', listingId, q);
  },
  async writeRates(ctx, listingId, days) {
    gate(ctx);
    checkDays(days);
    for (const d of days) {
      if (!/^\d+(\.\d{1,2})?$/.test(d.amount) || Number(d.amount) <= 0) {
        throw new AdapterError('permanent', `Mock: invalid rate ${d.amount} on ${d.date}`);
      }
    }
    return remember(ctx, 'rates', listingId, days);
  },
  async readRestrictions(ctx, listingId, q) {
    gate(ctx);
    return recall<RestrictionDay>(ctx, 'restrictions', listingId, q);
  },
  async writeRestrictions(ctx, listingId, days) {
    gate(ctx);
    checkDays(days);
    return remember(ctx, 'restrictions', listingId, days);
  },
  async sendMessage(ctx, m) {
    gate(ctx);
    if (!m.body.trim()) throw new AdapterError('permanent', 'Mock: empty message');
    return { externalId: `msg-${m.reservationExternalId}-${m.body.length}` };
  },

  verifyWebhook(rawBody, headers, secret) {
    const got = headers[SIGNATURE_HEADER];
    if (!got || !secret) return false;
    const want = Buffer.from(signMockWebhook(rawBody, secret));
    const have = Buffer.from(got);
    return have.length === want.length && timingSafeEqual(have, want);
  },

  parseWebhook(rawBody): WebhookEvent {
    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AdapterError('permanent', 'Mock: webhook body is not JSON');
    }
    const b = body as { id?: unknown; type?: unknown; reservation?: Partial<ExternalReservation> };
    if (typeof b.id !== 'string' || !/^[\w.:-]{1,100}$/.test(b.id)) {
      throw new AdapterError('permanent', 'Mock: webhook has no valid id');
    }
    const type =
      b.type === 'reservation.created' ||
      b.type === 'reservation.modified' ||
      b.type === 'reservation.cancelled'
        ? b.type
        : 'other';
    const r = b.reservation;
    const reservation =
      type !== 'other' &&
      r &&
      typeof r.externalId === 'string' &&
      typeof r.listingExternalId === 'string'
        ? {
            externalId: r.externalId,
            listingExternalId: r.listingExternalId,
            status:
              type === 'reservation.cancelled' ? ('cancelled' as const) : ('confirmed' as const),
            checkIn: String(r.checkIn ?? ''),
            checkOut: String(r.checkOut ?? ''),
            adults: Number(r.adults ?? 1),
            children: Number(r.children ?? 0),
            guestName: String(r.guestName ?? 'Guest'),
            total: r.total == null ? null : String(r.total),
            currency: String(r.currency ?? 'INR'),
          }
        : null;
    return { eventId: b.id, type, reservation };
  },
};
