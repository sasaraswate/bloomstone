import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { ChannelSyncService } from './sync.service.js';
import { safeErrorForLog } from '../common/logging/logging.js';

const TICK_MS = 30_000;

/**
 * In-process worker for the channel sync queue (no paid queue service). Every 30 seconds,
 * and right after a job is queued, it runs due jobs. Several API instances can run it: jobs
 * are claimed with SKIP LOCKED and a lease. Off when CHANNEL_SYNC_ENABLED=false (tests).
 */
@Injectable()
export class ChannelSyncScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private again = false;

  constructor(
    private readonly sync: ChannelSyncService,
    @Inject(ENV) private readonly env: Env,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('ChannelSyncScheduler');
  }

  get enabled() {
    return this.env.CHANNEL_SYNC_ENABLED && Boolean(this.env.DATABASE_URL);
  }

  onApplicationBootstrap() {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Run soon (after a job was queued), without waiting for the next tick. */
  kick() {
    if (!this.enabled) return;
    setTimeout(() => void this.tick(), 50).unref();
  }

  async tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.sync.drain(5);
      } while (this.again);
    } catch (e) {
      this.logger.warn({ error: safeErrorForLog(e) }, 'channel sync tick failed');
    } finally {
      this.running = false;
    }
  }
}
