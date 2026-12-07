/**
 * Payment-provider abstraction (playbook Prompt 13). The app never sees card data: the
 * provider hosts the payment page, and tells us the outcome through signed webhooks. Only
 * references (subscription, payment and invoice ids) are stored.
 */
export type BillingIntervalKey = 'monthly' | 'annual';

export interface CheckoutRequest {
  /** The provider's own plan id for this plan and interval (set by a super-admin). */
  providerPlanId: string;
  interval: BillingIntervalKey;
  tenantId: string;
  planCode: string;
  checkoutId: string;
}

export interface CheckoutResult {
  providerSubscriptionId: string;
  /** Hosted payment page the owner is sent to. */
  checkoutUrl: string | null;
  providerStatus: string;
}

/** What a webhook means for us, whatever the provider calls it. */
export type ProviderEventKind =
  | 'activated' // first payment authorised and subscription running
  | 'charged' // a renewal (or first) payment succeeded
  | 'payment_failed' // a charge failed; the provider will retry
  | 'halted' // the provider gave up retrying
  | 'cancelled'
  | 'completed' // all billing cycles done
  | 'other';

export interface ProviderPayment {
  id: string;
  /** Decimal string in major units, e.g. "2499.00". */
  amount: string;
  currency: string;
  status: string;
  invoiceId: string | null;
}

export interface ProviderEvent {
  eventId: string;
  type: string;
  kind: ProviderEventKind;
  /** Event time from the provider (for ordering), or null. */
  createdAt: Date | null;
  providerSubscriptionId: string | null;
  providerPlanId: string | null;
  providerStatus: string | null;
  currentStart: Date | null;
  currentEnd: Date | null;
  payment: ProviderPayment | null;
}

export interface PaymentProvider {
  readonly key: string;
  readonly name: string;
  /** Always 'test' in this release; live mode is refused at start-up. */
  readonly mode: 'test';
  createCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
  /** Cancel at the provider. atCycleEnd: keep it running until the paid period ends. */
  cancel(providerSubscriptionId: string, atCycleEnd: boolean): Promise<void>;
  /** Constant-time check of the webhook signature over the raw body. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): boolean;
  /** Parse a verified webhook body. Throws on a body it cannot understand. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): ProviderEvent;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
