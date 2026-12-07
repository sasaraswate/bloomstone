import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { featureMap, hasFeature } from '../../src/billing/entitlements.js';
import { applyProviderEvent, type SubscriptionRow } from '../../src/billing/provider-events.js';
import type { ProviderEvent } from '../../src/billing/providers/provider.js';
import {
  minorToDecimal,
  RazorpayProvider,
  TOTAL_COUNT,
} from '../../src/billing/providers/razorpay.js';
import { canAdminTransition, computeStanding } from '../../src/billing/standing.js';
import { loadEnv } from '../../src/config/env.js';

const now = new Date('2026-12-07T10:00:00Z');
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
const sub = (over: Partial<Parameters<typeof computeStanding>[0] & object> = {}) => ({
  status: 'trialing' as const,
  trialEndsAt: days(10),
  currentPeriodEnd: null,
  graceUntil: null,
  cancelAtPeriodEnd: false,
  ...over,
});

describe('subscription standing', () => {
  it('gives full access during the trial, read-only once it ends', () => {
    expect(computeStanding(sub(), now)).toMatchObject({
      effectiveStatus: 'trialing',
      access: 'full',
      reason: 'trial',
      daysLeft: 10,
    });
    expect(computeStanding(sub({ trialEndsAt: days(-1) }), now)).toMatchObject({
      status: 'trialing',
      effectiveStatus: 'expired',
      access: 'read_only',
      reason: 'trial_ended',
      daysLeft: 0,
    });
  });

  it('keeps access through the grace period after a failed payment, not after', () => {
    const pastDue = sub({ status: 'past_due', graceUntil: days(3) });
    expect(computeStanding(pastDue, now)).toMatchObject({
      access: 'full',
      reason: 'grace',
      daysLeft: 3,
    });
    expect(computeStanding({ ...pastDue, graceUntil: days(-0.01) }, now)).toMatchObject({
      effectiveStatus: 'expired',
      access: 'read_only',
      reason: 'grace_ended',
    });
  });

  it('keeps a cancelled subscription usable until the paid period ends', () => {
    const c = sub({ status: 'cancelled', currentPeriodEnd: days(5) });
    expect(computeStanding(c, now)).toMatchObject({ access: 'full', reason: 'cancelled' });
    expect(computeStanding({ ...c, currentPeriodEnd: days(-1) }, now).access).toBe('read_only');
    expect(computeStanding(sub({ status: 'expired' }), now).access).toBe('read_only');
    expect(
      computeStanding(sub({ status: 'active', currentPeriodEnd: days(20) }), now),
    ).toMatchObject({
      access: 'full',
      reason: 'paid',
    });
    expect(computeStanding(null, now)).toMatchObject({ access: 'full', reason: 'no_subscription' });
  });

  it('allows only sensible manual transitions', () => {
    expect(canAdminTransition('trialing', 'active')).toBe(true);
    expect(canAdminTransition('expired', 'active')).toBe(true);
    expect(canAdminTransition('expired', 'past_due')).toBe(false);
    expect(canAdminTransition('trialing', 'past_due')).toBe(false);
    expect(canAdminTransition('active', 'active')).toBe(true);
  });
});

describe('entitlements', () => {
  it('treats missing or non-true values as not included', () => {
    expect(hasFeature({ market_intelligence: true }, 'market_intelligence')).toBe(true);
    expect(hasFeature({ market_intelligence: 'yes' }, 'market_intelligence')).toBe(false);
    expect(hasFeature(null, 'channel_manager')).toBe(false);
    expect(featureMap({ channel_manager: true, unknown: true })).toEqual({
      market_intelligence: false,
      channel_manager: true,
    });
  });
});

describe('provider events', () => {
  const row: SubscriptionRow = {
    status: 'active',
    currentPeriodStart: days(-10),
    currentPeriodEnd: days(20),
    graceUntil: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
  };
  const ev = (over: Partial<ProviderEvent>): ProviderEvent => ({
    eventId: 'e1',
    type: 'x',
    kind: 'other',
    createdAt: now,
    providerSubscriptionId: 'sub_1',
    providerPlanId: null,
    providerStatus: null,
    currentStart: null,
    currentEnd: null,
    payment: null,
    ...over,
  });

  it('starts a grace period on a failed payment and keeps it on retries', () => {
    const p = applyProviderEvent(
      row,
      ev({ kind: 'payment_failed', providerStatus: 'pending' }),
      7,
      now,
    );
    expect(p).toMatchObject({ status: 'past_due', graceUntil: days(7), providerStatus: 'pending' });
    const again = applyProviderEvent(
      { ...row, status: 'past_due', graceUntil: days(7) },
      ev({ kind: 'halted' }),
      7,
      days(2),
    );
    expect(again!.graceUntil).toEqual(days(7));
  });

  it('reactivates on a successful charge and never moves the period backwards', () => {
    const p = applyProviderEvent(
      { ...row, status: 'past_due', graceUntil: days(3) },
      ev({ kind: 'charged', currentStart: days(20), currentEnd: days(50) }),
      7,
      now,
    );
    expect(p).toMatchObject({ status: 'active', graceUntil: null, currentPeriodEnd: days(50) });
    const old = applyProviderEvent(
      row,
      ev({ kind: 'charged', currentStart: days(-40), currentEnd: days(-10) }),
      7,
      now,
    );
    expect(old!.currentPeriodEnd).toBeUndefined();
  });

  it('maps cancellation and completion, and ignores failures after cancellation', () => {
    expect(applyProviderEvent(row, ev({ kind: 'cancelled' }), 7, now)).toMatchObject({
      status: 'cancelled',
      cancelledAt: now,
    });
    expect(applyProviderEvent(row, ev({ kind: 'completed' }), 7, now)!.status).toBe('expired');
    expect(
      applyProviderEvent({ ...row, status: 'cancelled' }, ev({ kind: 'payment_failed' }), 7, now)!
        .status,
    ).toBeUndefined();
    expect(applyProviderEvent(row, ev({ kind: 'other' }), 7, now)).toBeNull();
  });
});

describe('Razorpay provider (test mode)', () => {
  const secret = 'whsec-test-0123456789';
  const make = (fetchImpl?: typeof fetch) =>
    new RazorpayProvider({
      keyId: 'rzp_test_ABC123',
      keySecret: 'key-secret-0123',
      webhookSecret: secret,
      fetch: fetchImpl,
    });

  it('refuses live keys, in code and in configuration', () => {
    expect(
      () =>
        new RazorpayProvider({
          keyId: 'rzp_live_ABC',
          keySecret: 'x'.repeat(10),
          webhookSecret: 'y'.repeat(10),
        }),
    ).toThrow(/test-mode/);
    expect(() =>
      loadEnv({
        NODE_ENV: 'test',
        RAZORPAY_KEY_ID: 'rzp_live_ABC123',
        RAZORPAY_KEY_SECRET: 'secret-123',
        RAZORPAY_WEBHOOK_SECRET: 'secret-456',
      }),
    ).toThrow(/RAZORPAY_KEY_ID/);
    expect(() => loadEnv({ NODE_ENV: 'test', RAZORPAY_KEY_ID: 'rzp_test_ABC123' })).toThrow(
      /RAZORPAY_KEY_SECRET/,
    );
  });

  it('verifies the HMAC-SHA256 signature over the raw body', () => {
    const p = make();
    const body = Buffer.from('{"event":"subscription.charged"}');
    const sig = createHmac('sha256', secret).update(body).digest('hex');
    expect(p.verifyWebhook(body, { 'x-razorpay-signature': sig })).toBe(true);
    expect(
      p.verifyWebhook(Buffer.from('{"event":"subscription.halted"}'), {
        'x-razorpay-signature': sig,
      }),
    ).toBe(false);
    expect(p.verifyWebhook(body, { 'x-razorpay-signature': 'nothex' })).toBe(false);
    expect(p.verifyWebhook(body, {})).toBe(false);
  });

  it('parses subscription and payment entities; amounts in paise become rupees', () => {
    expect(minorToDecimal(249900)).toBe('2499.00');
    expect(minorToDecimal(5)).toBe('0.05');
    expect(() => minorToDecimal(1.5)).toThrow();
    const body = Buffer.from(
      JSON.stringify({
        event: 'subscription.charged',
        created_at: 1_800_000_000,
        payload: {
          subscription: {
            entity: {
              id: 'sub_X',
              plan_id: 'plan_P',
              status: 'active',
              current_start: 1_800_000_000,
              current_end: 1_802_592_000,
            },
          },
          payment: {
            entity: {
              id: 'pay_1',
              amount: 249900,
              currency: 'INR',
              status: 'captured',
              invoice_id: 'inv_1',
            },
          },
        },
      }),
    );
    const e = make().parseWebhook(body, { 'x-razorpay-event-id': 'evt_1' });
    expect(e).toMatchObject({
      eventId: 'evt_1',
      kind: 'charged',
      providerSubscriptionId: 'sub_X',
      providerStatus: 'active',
      payment: { id: 'pay_1', amount: '2499.00', currency: 'INR', invoiceId: 'inv_1' },
    });
    expect(e.currentEnd).toEqual(new Date(1_802_592_000_000));
    expect(make().parseWebhook(body, {}).eventId).toMatch(/^sha256:/);
    expect(make().parseWebhook(Buffer.from('{"event":"subscription.pending"}'), {}).kind).toBe(
      'payment_failed',
    );
  });

  it('creates a subscription with basic auth and returns the hosted payment link', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({ id: 'sub_NEW', status: 'created', short_url: 'https://rzp.io/i/x' }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const r = await make(fake).createCheckout({
      providerPlanId: 'plan_P',
      interval: 'annual',
      tenantId: 't1',
      planCode: 'professional',
      checkoutId: 'c1',
    });
    expect(r).toEqual({
      providerSubscriptionId: 'sub_NEW',
      checkoutUrl: 'https://rzp.io/i/x',
      providerStatus: 'created',
    });
    expect(calls[0]!.url).toBe('https://api.razorpay.com/v1/subscriptions');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('rzp_test_ABC123:key-secret-0123').toString('base64')}`,
    );
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      plan_id: 'plan_P',
      total_count: TOTAL_COUNT.annual,
      notes: { tenant_id: 't1', checkout_id: 'c1' },
    });
  });

  it('turns provider refusals into safe errors', async () => {
    const fake = (async () =>
      new Response(JSON.stringify({ error: { description: 'The id provided does not exist' } }), {
        status: 400,
      })) as unknown as typeof fetch;
    await expect(make(fake).cancel('sub_ABC', true)).rejects.toThrow(/does not exist/);
    await expect(make(fake).cancel('../x', true)).rejects.toThrow(/Not a Razorpay/);
  });
});
