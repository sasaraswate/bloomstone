import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { FeedbackModule } from './feedback/feedback.module.js';
import { ThrottlerModule } from '@nestjs/throttler';
import { AccessGuard } from './auth/access.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { UserThrottlerGuard } from './auth/throttler.guard.js';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter.js';
import { loggerParams } from './common/logging/logging.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.js';
import { BillingModule } from './billing/billing.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { CalendarModule } from './calendar/calendar.module.js';
import { DatabaseModule } from './db/database.module.js';
import { IcalModule } from './ical/ical.module.js';
import { MarketModule } from './market/market.module.js';
import { ChannelsModule } from './channels/channels.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { PlatformDbModule } from './platform/platform-db.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { PricingModule } from './pricing/pricing.module.js';
import { HealthController } from './health/health.controller.js';
import { EmailModule } from './email/email.module.js';
import { PropertiesModule } from './properties/properties.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';

/** General API limit per signed-in user (or per IP when anonymous). Auth routes have stricter limits. */
export const API_RATE_LIMIT = { ttl: 60_000, limit: 300 };

/**
 * Root module of the modular monolith. Each business area (tenancy, properties,
 * reservations, calendar, channels, pricing, finance, housekeeping, notifications,
 * billing) will be its own Nest module imported here.
 */
@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.register(env),
        LoggerModule.forRoot(loggerParams(env)),
        DatabaseModule,
        PlatformDbModule,
        ThrottlerModule.forRoot({
          throttlers: [{ name: 'default', ...API_RATE_LIMIT }],
          skipIf: () => !env.RATE_LIMIT_ENABLED,
        }),
        AuthModule,
        EmailModule,
        TenancyModule,
        PropertiesModule,
        BookingsModule,
        CalendarModule,
        IcalModule,
        PricingModule,
        MarketModule,
        ChannelsModule,
        FinanceModule,
        OperationsModule,
        BillingModule,
        PlatformModule,
        FeedbackModule,
      ],
      controllers: [HealthController],
      providers: [
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        // Order matters: authenticate first, then rate-limit per user.
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_GUARD, useClass: UserThrottlerGuard },
      ],
    };
  }
}
