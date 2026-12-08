import {
  Inject,
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { tap, type Observable } from 'rxjs';
import type { AccessRequest } from '../auth/access.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/config.module.js';
import type { DatabaseHandle } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { productEvents } from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import { ACTIVE_EVENT, PRODUCT_EVENTS, type EventProps } from './events.js';

const PREFIX = /^\/api\/v1/;

/**
 * Records allow-listed product events (src/analytics/events.ts) after a request succeeds.
 * Recording happens after the response is produced and never fails the request: an error is
 * logged and dropped. See docs/launch/ANALYTICS.md.
 */
@Injectable()
export class ProductEventsInterceptor implements NestInterceptor {
  private readonly log = new Logger('ProductEvents');
  /** Workspaces already marked active today (per API process; a restart may add one more). */
  private active = { day: '', seen: new Set<string>() };

  constructor(
    @Inject(DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.env.PRODUCT_ANALYTICS_ENABLED || !this.handle || context.getType() !== 'http')
      return next.handle();
    const req = context.switchToHttp().getRequest<AccessRequest>();
    return next.handle().pipe(
      tap((result) => {
        void this.record(req, result).catch((e: unknown) =>
          this.log.warn(`event not recorded: ${e instanceof Error ? e.message : String(e)}`),
        );
      }),
    );
  }

  /** Visible for tests. */
  async record(req: AccessRequest, result: unknown): Promise<void> {
    const route = (req.route as { path?: string } | undefined)?.path;
    if (!route) return;
    const key = `${req.method} ${route.replace(PREFIX, '')}`;
    const rule = PRODUCT_EVENTS[key];
    const tenantId =
      req.access?.tenant?.id ??
      (key === 'POST /workspaces'
        ? (result as { workspace?: { id?: string } })?.workspace?.id
        : undefined);
    if (!tenantId) return;

    const rows: { name: string; props: EventProps }[] = [];
    const today = new Date().toISOString().slice(0, 10);
    if (this.active.day !== today) this.active = { day: today, seen: new Set() };
    if (!this.active.seen.has(tenantId)) {
      this.active.seen.add(tenantId);
      rows.push({ name: ACTIVE_EVENT, props: {} });
    }
    if (rule) {
      const props = rule.props
        ? rule.props({ body: req.body, query: req.query as Record<string, unknown>, result })
        : {};
      if (props) rows.push({ name: rule.name, props });
    }
    if (!rows.length || !this.handle) return;
    await withTenant(this.handle.db, { tenantId }, (tx) =>
      tx.insert(productEvents).values(rows.map((r) => ({ tenantId, ...r }))),
    );
  }
}
