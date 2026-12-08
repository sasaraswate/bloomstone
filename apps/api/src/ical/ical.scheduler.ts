import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { IcalService } from './ical.service.js';
import { safeErrorForLog } from '../common/logging/logging.js';

const TICK_MS = 60_000;

/**
 * Scheduled iCal sync, in-process (no paid queue). Every minute each API instance claims up
 * to 10 due feeds with `FOR UPDATE SKIP LOCKED` plus a 5-minute lease, so several instances
 * never sync the same feed at once. Failed feeds come back later with exponential backoff.
 */
@Injectable()
export class IcalScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly svc: IcalService,
    @Inject(ENV) private readonly env: Env,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('IcalScheduler');
  }

  onApplicationBootstrap() {
    if (!this.env.ICAL_SYNC_ENABLED || !this.env.DATABASE_URL) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 5_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.running) return 0;
    this.running = true;
    try {
      let total = 0;
      for (let i = 0; i < 5; i++) {
        const n = await this.svc.syncDue(10);
        total += n;
        if (n < 10) break;
      }
      return total;
    } catch (e) {
      this.logger.warn({ error: safeErrorForLog(e) }, 'iCal scheduler tick failed');
      return 0;
    } finally {
      this.running = false;
    }
  }
}
