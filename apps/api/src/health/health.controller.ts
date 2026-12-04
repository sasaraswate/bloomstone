import { Controller, Get, Inject, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/decorators.js';
import type { Response } from 'express';
import { DATABASE } from '../db/database.module.js';
import type { DatabaseHandle } from '../db/client.js';

export interface HealthResponse {
  status: 'ok';
  service: 'bloomstone-api';
  time: string;
}

export type CheckState = 'ok' | 'error' | 'not_configured';

export interface ReadinessResponse {
  status: 'ok' | 'error';
  checks: { database: CheckState };
  time: string;
}

const DB_CHECK_TIMEOUT_MS = 2000;

@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: DatabaseHandle | null) {}

  /** Liveness: the process is up. No dependencies, so it never flaps with the database. */
  @Get()
  check(): HealthResponse {
    return { status: 'ok', service: 'bloomstone-api', time: new Date().toISOString() };
  }

  /** Readiness: can serve traffic. 503 when a configured dependency is down. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<ReadinessResponse> {
    const database = await this.checkDatabase();
    const ok = database !== 'error';
    res.status(ok ? 200 : 503);
    return { status: ok ? 'ok' : 'error', checks: { database }, time: new Date().toISOString() };
  }

  private async checkDatabase(): Promise<CheckState> {
    if (!this.db) return 'not_configured';
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.db.pool.query('select 1'),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), DB_CHECK_TIMEOUT_MS);
        }),
      ]);
      return 'ok';
    } catch {
      return 'error';
    } finally {
      clearTimeout(timer);
    }
  }
}
