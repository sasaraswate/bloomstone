import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { createDatabase, type DatabaseHandle } from './client.js';

export const DATABASE = Symbol('DATABASE');

/**
 * Provides the app-role database handle (or null when DATABASE_URL is not set, which is
 * only allowed outside production). Request handlers must use withTenant() for tenant data.
 */
@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [ENV],
      useFactory: (env: Env): DatabaseHandle | null =>
        env.DATABASE_URL ? createDatabase(env.DATABASE_URL) : null,
    },
  ],
  exports: [DATABASE],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  async onApplicationShutdown(): Promise<void> {
    await this.handle?.close();
  }
}
