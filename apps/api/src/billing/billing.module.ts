import { Module } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { BillingController, BillingWebhooksController } from './billing.controller.js';
import { BillingScheduler } from './billing.scheduler.js';
import { BillingWebhooksService } from './billing-webhooks.service.js';
import { BillingService } from './billing.service.js';
import type { PaymentProvider } from './providers/provider.js';
import { RazorpayProvider } from './providers/razorpay.js';
import { PAYMENT_PROVIDER } from './tokens.js';

/** Plans, subscriptions, payment provider (Razorpay test mode) and webhooks. */
@Module({
  controllers: [BillingController, BillingWebhooksController],
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env): PaymentProvider | null =>
        env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET
          ? new RazorpayProvider({
              keyId: env.RAZORPAY_KEY_ID,
              keySecret: env.RAZORPAY_KEY_SECRET,
              webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
              baseUrl: env.RAZORPAY_API_URL,
            })
          : null,
    },
    BillingService,
    BillingWebhooksService,
    BillingScheduler,
  ],
  exports: [BillingService, BillingScheduler, PAYMENT_PROVIDER],
})
export class BillingModule {}
