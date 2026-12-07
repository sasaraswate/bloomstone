import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mockAdapter, signMockWebhook } from '../../src/channels/adapters/mock/index.js';
import {
  AdapterError,
  CAPABILITIES,
  CAPABILITY_METHODS,
  type AdapterContext,
  type ChannelAdapter,
} from '../../src/channels/adapters/types.js';
import { ADAPTERS, describe as describeAdapter } from '../../src/channels/registry.js';
import { CHANNEL_SEED } from '../../src/db/seed-data.js';

const ROOT = path.resolve(__dirname, '../../../..');
const OTAS = ['airbnb', 'booking_com', 'agoda', 'makemytrip', 'expedia'];

/** Rules every adapter must follow. */
describe.each(ADAPTERS.map((a) => [a.key, a] as const))('adapter %s', (_key, a: ChannelAdapter) => {
  it('implements exactly the methods its capabilities declare', () => {
    for (const c of CAPABILITIES) {
      for (const m of CAPABILITY_METHODS[c]) {
        expect(typeof a[m] === 'function', `${a.key}.${String(m)} vs ${c}`).toBe(a.capabilities[c]);
      }
    }
  });

  it('never asks for a password', () => {
    for (const f of a.credentialFields) {
      expect(f.kind === 'api_key' || f.kind === 'access_token').toBe(true);
      expect(`${f.key} ${f.label}`.toLowerCase()).not.toMatch(/pass(word)?|pwd|login/);
    }
  });

  it('has documentation in the repository', () => {
    expect(existsSync(path.join(ROOT, a.docs)), a.docs).toBe(true);
  });

  it('declares webhook signing only with webhook support', () => {
    expect(a.webhookSignature !== 'none').toBe(a.capabilities.receiveWebhooks);
  });

  it('can be connected only with a way to authenticate and list listings', () => {
    if (a.connectable) {
      expect(a.credentialFields.length).toBeGreaterThan(0);
      expect(typeof a.testConnection).toBe('function');
      expect(typeof a.listListings).toBe('function');
    }
  });
});

describe('channel registry', () => {
  it('keeps every OTA as a placeholder with no capabilities until partner approval', () => {
    for (const key of OTAS) {
      const a = ADAPTERS.find((x) => x.key === key)!;
      expect(a.status).toBe('awaiting_partner_approval');
      expect(a.connectable).toBe(false);
      expect(Object.values(a.capabilities).some(Boolean)).toBe(false);
      const fns = Object.entries(a).filter(([, v]) => typeof v === 'function');
      expect(fns).toEqual([]);
      const readme = readFileSync(path.join(ROOT, a.docs), 'utf8');
      // The placeholder docs must not pretend to know endpoints or auth.
      expect(readme).toMatch(/Status: not implemented/);
      expect(readme).not.toMatch(/https?:\/\/api\./i);
    }
  });

  it('keeps iCal calendar-only and not connectable as a channel account', () => {
    const ical = ADAPTERS.find((a) => a.key === 'ical')!;
    expect(ical.status).toBe('calendar_only');
    expect(ical.connectable).toBe(false);
    expect(
      Object.entries(ical.capabilities)
        .filter(([, v]) => v)
        .map(([k]) => k),
    ).toEqual(['readAvailability', 'writeAvailability']);
  });

  it('hides the mock connector when it is disabled (production)', () => {
    expect(describeAdapter(mockAdapter, false).connectable).toBe(false);
    expect(describeAdapter(mockAdapter, true).connectable).toBe(true);
  });

  it('seed rows mirror the registry', () => {
    expect(CHANNEL_SEED.map((c) => [c.key, c.integrationStatus, c.capabilities])).toEqual(
      ADAPTERS.map((a) => [a.key, a.status, a.capabilities]),
    );
  });
});

// ------------------------------------------------------------------ mock behaviour

const ctx = (apiKey: string, attempt = 1): AdapterContext => ({
  accountId: '6f1c1e5e-0000-4000-8000-000000000001',
  externalAccountId: null,
  credentials: { apiKey },
  attempt,
  today: '2027-01-10',
});

describe('mock connector', () => {
  it('authenticates with mock_ keys only', async () => {
    await expect(mockAdapter.testConnection!(ctx('mock_ok'))).resolves.toMatchObject({ ok: true });
    await expect(mockAdapter.testConnection!(ctx('real-looking-key'))).rejects.toMatchObject({
      code: 'auth',
    });
    await expect(mockAdapter.listListings!(ctx('mock_fail_auth'))).rejects.toBeInstanceOf(
      AdapterError,
    );
  });

  it('simulates temporary failures that succeed on retry', async () => {
    const e = await mockAdapter.listListings!(ctx('mock_flaky', 1)).catch((x: AdapterError) => x);
    expect(e).toBeInstanceOf(AdapterError);
    expect((e as AdapterError).retryable).toBe(true);
    await expect(mockAdapter.listListings!(ctx('mock_flaky', 2))).resolves.toHaveLength(3);
    await expect(mockAdapter.listListings!(ctx('mock_down', 9))).rejects.toMatchObject({
      code: 'temporary',
    });
  });

  it('returns stable listings and reservations', async () => {
    const a = await mockAdapter.listListings!(ctx('mock_ok'));
    const b = await mockAdapter.listListings!(ctx('mock_ok'));
    expect(a).toEqual(b);
    expect(a.map((l) => l.externalId)).toEqual([
      'MOCK-6F1C1E5E-1',
      'MOCK-6F1C1E5E-2',
      'MOCK-6F1C1E5E-3',
    ]);
    const r = await mockAdapter.importReservations!(ctx('mock_ok'), { from: '2027-01-10' });
    expect(r).toHaveLength(4);
    expect(r[0]).toMatchObject({
      externalId: 'MOCK-6F1C1E5E-1-R1',
      checkIn: '2027-01-17',
      checkOut: '2027-01-19',
      status: 'confirmed',
    });
    expect(r.filter((x) => x.status === 'cancelled')).toHaveLength(1);
  });

  it('accepts writes and reads them back', async () => {
    const c = ctx('mock_ok');
    await mockAdapter.writeRates!(c, 'L1', [
      { date: '2027-01-11', amount: '4500', currency: 'INR' },
    ]);
    await expect(
      mockAdapter.readRates!(c, 'L1', { from: '2027-01-10', to: '2027-01-20' }),
    ).resolves.toEqual([{ date: '2027-01-11', amount: '4500', currency: 'INR' }]);
    await expect(
      mockAdapter.writeRates!(c, 'L1', [{ date: '2027-01-12', amount: '-1', currency: 'INR' }]),
    ).rejects.toMatchObject({ code: 'permanent' });
    await expect(
      mockAdapter.writeAvailability!(c, 'L1', [{ date: '2027-01-11', available: false }]),
    ).resolves.toEqual({ accepted: 1 });
  });

  it('verifies webhook signatures in constant time and parses events', () => {
    const body = Buffer.from(
      JSON.stringify({
        id: 'evt_1',
        type: 'reservation.created',
        reservation: {
          externalId: 'X1',
          listingExternalId: 'L1',
          checkIn: '2027-02-01',
          checkOut: '2027-02-03',
          adults: 2,
          guestName: 'A Guest',
          total: '6000.00',
          currency: 'INR',
        },
      }),
    );
    const sig = signMockWebhook(body, 'secret-1');
    expect(mockAdapter.verifyWebhook!(body, { 'x-mock-signature': sig }, 'secret-1')).toBe(true);
    expect(mockAdapter.verifyWebhook!(body, { 'x-mock-signature': sig }, 'secret-2')).toBe(false);
    expect(mockAdapter.verifyWebhook!(body, {}, 'secret-1')).toBe(false);
    expect(
      mockAdapter.verifyWebhook!(Buffer.from(`${body} `), { 'x-mock-signature': sig }, 'secret-1'),
    ).toBe(false);
    const e = mockAdapter.parseWebhook!(body, {});
    expect(e).toMatchObject({ eventId: 'evt_1', type: 'reservation.created' });
    expect(e.reservation).toMatchObject({ externalId: 'X1', status: 'confirmed', adults: 2 });
    expect(() => mockAdapter.parseWebhook!(Buffer.from('nope'), {})).toThrow(AdapterError);
  });
});
