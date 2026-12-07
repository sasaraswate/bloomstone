import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { createDatabase, type Database, type DatabaseHandle } from '../db/client.js';
import { PlatformRepository } from './platform.repository.js';
import { PLATFORM_DATABASE } from './tokens.js';

export { PLATFORM_DATABASE };

/**
 * The platform-role connection (scripts/db/bootstrap.sql, migration 0010). Used ONLY for
 * platform operations: super-admin screens, the plan catalogue, subscriptions and payment
 * webhooks. Ordinary tenant data never goes through it.
 */
@Global()
@Module({
  providers: [
    {
      provide: PLATFORM_DATABASE,
      inject: [ENV],
      useFactory: (env: Env): DatabaseHandle | null =>
        env.PLATFORM_DATABASE_URL ? createDatabase(env.PLATFORM_DATABASE_URL, { max: 5 }) : null,
    },
    PlatformRepository,
  ],
  exports: [PLATFORM_DATABASE, PlatformRepository],
})
export class PlatformDbModule implements OnApplicationShutdown {
  constructor(@Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null) {}

  async onApplicationShutdown(): Promise<void> {
    await this.handle?.close();
  }
}

export function platformDb(handle: DatabaseHandle | null): Database {
  if (!handle) {
    throw new ApiError('SERVICE_UNAVAILABLE', 'Billing is not configured on this server');
  }
  return handle.db;
}
