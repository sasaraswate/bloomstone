import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  ProviderError,
  type CheckoutRequest,
  type CheckoutResult,
  type PaymentProvider,
  type ProviderEvent,
  type ProviderEventKind,
} from './provider.js';

/**
 * Razorpay Subscriptions, TEST MODE ONLY (docs/BILLING.md).
 *
 * Uses only Razorpay's documented REST API with HTTP Basic auth (key id + key secret):
 *   POST /v1/subscriptions              create a subscription for a plan; returns short_url,
 *                                        Razorpay's hosted page where the customer pays
 *   POST /v1/subscriptions/:id/cancel   cancel (now, or at the end of the billing cycle)
 * and its webhooks, signed with HMAC-SHA256 of the raw body using the webhook secret, in the
 * X-Razorpay-Signature header; X-Razorpay-Event-Id identifies an event across retries.
 *
 * Card details are entered on Razorpay's page and never reach this server. Plans are created
 * in the Razorpay dashboard; a super-admin pastes their plan ids into the plan catalogue.
 * NOT YET TESTED WITH REAL RAZORPAY TEST CREDENTIALS: covered by unit tests with a fake
 * HTTP layer and locally signed webhooks only.
 */
export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

/** Billing cycles to authorise up front (Razorpay requires a count or an end date). */
export const TOTAL_COUNT = { monthly: 120, annual: 10 } as const;

const EVENT_KINDS: Record<string, ProviderEventKind> = {
  'subscription.activated': 'activated',
  'subscription.charged': 'charged',
  'subscription.pending': 'payment_failed',
  'subscription.halted': 'halted',
  'subscription.cancelled': 'cancelled',
  'subscription.completed': 'completed',
};

const header = (h: Record<string, string | undefined>, name: string) =>
  h[name] ?? h[name.toLowerCase()];

const unix = (v: unknown): Date | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? new Date(v * 1000) : null;

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Razorpay amounts are integers in the smallest unit (paise). "249900" -> "2499.00". */
export function minorToDecimal(v: unknown): string {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
    throw new ProviderError('invalid amount in webhook');
  }
  const s = String(v).padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

export class RazorpayProvider implements PaymentProvider {
  readonly key = 'razorpay';
  readonly name = 'Razorpay';
  readonly mode = 'test' as const;
  private readonly baseUrl: string;
  private readonly http: typeof fetch;

  constructor(private readonly cfg: RazorpayConfig) {
    if (!cfg.keyId.startsWith('rzp_test_')) {
      throw new Error('Only Razorpay test-mode keys (rzp_test_…) are allowed');
    }
    this.baseUrl = cfg.baseUrl ?? 'https://api.razorpay.com/v1';
    this.http = cfg.fetch ?? fetch;
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.http(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString('base64')}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ProviderError('Could not reach Razorpay');
    }
    const json = (await res.json().catch(() => ({}))) as {
      error?: { description?: string };
    } & T;
    if (!res.ok) {
      // Razorpay's error description is safe to show (no secrets); keep it short.
      const msg = json.error?.description?.slice(0, 200) ?? `HTTP ${res.status}`;
      throw new ProviderError(`Razorpay refused the request: ${msg}`, res.status);
    }
    return json;
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
    const sub = await this.call<{ id?: string; status?: string; short_url?: string }>(
      '/subscriptions',
      {
        plan_id: req.providerPlanId,
        total_count: TOTAL_COUNT[req.interval],
        customer_notify: 1,
        notes: { tenant_id: req.tenantId, checkout_id: req.checkoutId, plan: req.planCode },
      },
    );
    if (!sub.id) throw new ProviderError('Razorpay did not return a subscription id');
    return {
      providerSubscriptionId: sub.id,
      checkoutUrl: str(sub.short_url),
      providerStatus: sub.status ?? 'created',
    };
  }

  async cancel(providerSubscriptionId: string, atCycleEnd: boolean): Promise<void> {
    if (!/^sub_[A-Za-z0-9]+$/.test(providerSubscriptionId)) {
      throw new ProviderError('Not a Razorpay subscription id');
    }
    await this.call(`/subscriptions/${providerSubscriptionId}/cancel`, {
      cancel_at_cycle_end: atCycleEnd ? 1 : 0,
    });
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): boolean {
    const given = header(headers, 'x-razorpay-signature');
    if (!given || !/^[0-9a-f]{64}$/i.test(given)) return false;
    const expected = createHmac('sha256', this.cfg.webhookSecret).update(rawBody).digest();
    return timingSafeEqual(expected, Buffer.from(given, 'hex'));
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): ProviderEvent {
    let body: {
      event?: unknown;
      created_at?: unknown;
      payload?: {
        subscription?: { entity?: Record<string, unknown> };
        payment?: { entity?: Record<string, unknown> };
      };
    };
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new ProviderError('Webhook body is not JSON');
    }
    const type = str(body.event);
    if (!type) throw new ProviderError('Webhook has no event name');
    const sub = body.payload?.subscription?.entity ?? {};
    const pay = body.payload?.payment?.entity;
    const eventId =
      header(headers, 'x-razorpay-event-id') ??
      // Fallback: identical bodies are the same event.
      `sha256:${createHash('sha256').update(rawBody).digest('hex')}`;
    return {
      eventId: eventId.slice(0, 200),
      type,
      kind: EVENT_KINDS[type] ?? 'other',
      createdAt: unix(body.created_at),
      providerSubscriptionId: str(sub.id) ?? str(pay?.subscription_id),
      providerPlanId: str(sub.plan_id),
      providerStatus: str(sub.status),
      currentStart: unix(sub.current_start),
      currentEnd: unix(sub.current_end),
      payment: pay
        ? {
            id: str(pay.id) ?? 'unknown',
            amount: minorToDecimal(pay.amount),
            currency: (str(pay.currency) ?? 'INR').toUpperCase().slice(0, 3),
            status: str(pay.status) ?? 'unknown',
            invoiceId: str(pay.invoice_id),
          }
        : null,
    };
  }
}
