import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { desc, eq, sql } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import type { DatabaseHandle } from '../db/client.js';
import { feedback, productEvents, tenants, users } from '../db/schema/index.js';
import type { ListFeedbackQuery, TriageFeedbackInput } from '../feedback/schemas.js';
import { platformDb } from './platform-db.module.js';
import { PLATFORM_DATABASE } from './tokens.js';

/** Product events older than this are deleted by `purgeOldEvents` (docs/launch/ANALYTICS.md). */
export const EVENT_RETENTION_DAYS = 395; // about 13 months, for year-on-year comparison

/**
 * The Bloomstone team's view of the beta (playbook Prompt 16): every workspace's feedback,
 * and beta metrics computed from product events (docs/launch/BETA_METRICS.md).
 */
@Injectable()
export class BetaService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('BetaService');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(PLATFORM_DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Deletes expired product events once a day (not in tests, and only with a database). */
  onApplicationBootstrap() {
    if (!this.handle || this.env.NODE_ENV === 'test') return;
    const run = () =>
      this.purgeOldEvents().then(
        (n) => n && this.log.log(`deleted ${n} product events past retention`),
        (e: unknown) =>
          this.log.warn(`event purge failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    this.timer = setInterval(run, 24 * 3_600_000);
    this.timer.unref();
    void run();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private get db() {
    return platformDb(this.handle);
  }

  async listFeedback(q: ListFeedbackQuery) {
    const items = await this.db
      .select({
        id: feedback.id,
        workspace: tenants.name,
        tenantId: feedback.tenantId,
        kind: feedback.kind,
        rating: feedback.rating,
        message: feedback.message,
        page: feedback.page,
        status: feedback.status,
        teamNote: feedback.teamNote,
        createdAt: feedback.createdAt,
        from: users.displayName,
        email: users.email,
      })
      .from(feedback)
      .innerJoin(tenants, eq(tenants.id, feedback.tenantId))
      .innerJoin(users, eq(users.id, feedback.userId))
      .where(q.status ? eq(feedback.status, q.status) : undefined)
      .orderBy(desc(feedback.createdAt))
      .limit(q.limit);
    return { items };
  }

  async triageFeedback(id: string, input: TriageFeedbackInput) {
    const [row] = await this.db
      .update(feedback)
      .set({
        status: input.status,
        ...(input.teamNote !== undefined ? { teamNote: input.teamNote } : {}),
        updatedAt: new Date(),
      })
      .where(eq(feedback.id, id))
      .returning({ id: feedback.id, status: feedback.status, teamNote: feedback.teamNote });
    if (!row) throw new ApiError('NOT_FOUND', 'Feedback not found');
    return row;
  }

  /**
   * Per-workspace activity over the last `days` days: days active, and counts of the events
   * that make up the beta success metrics. Counts only; no personal data.
   */
  async metrics(days: number) {
    const { rows } = await this.db.execute<{
      tenant_id: string;
      workspace: string;
      created_at: string;
      active_days: number;
      last_active: string | null;
      events: Record<string, number>;
    }>(sql`
      with recent as (
        select tenant_id, name, occurred_at from product_events
         where occurred_at >= now() - make_interval(days => ${days})
      ), counts as (
        select tenant_id, jsonb_object_agg(name, n) as events
          from (select tenant_id, name, count(*)::int as n from recent group by 1, 2) c
         group by tenant_id
      ), activity as (
        select tenant_id,
               count(distinct (occurred_at at time zone 'Asia/Kolkata')::date)::int as active_days,
               max(occurred_at) as last_active
          from recent group by tenant_id
      )
      select t.id as tenant_id, t.name as workspace, t.created_at,
             coalesce(a.active_days, 0) as active_days, a.last_active,
             coalesce(c.events, '{}'::jsonb) as events
        from tenants t
        left join activity a on a.tenant_id = t.id
        left join counts c on c.tenant_id = t.id
       order by a.last_active desc nulls last, t.created_at desc`);
    return {
      days,
      workspaces: rows.map((r) => ({
        tenantId: r.tenant_id,
        workspace: r.workspace,
        createdAt: r.created_at,
        activeDays: r.active_days,
        lastActive: r.last_active,
        events: r.events,
      })),
    };
  }

  /** Deletes product events past the retention period. Returns how many were deleted. */
  async purgeOldEvents(): Promise<number> {
    const res = await this.db
      .delete(productEvents)
      .where(
        sql`${productEvents.occurredAt} < now() - make_interval(days => ${EVENT_RETENTION_DAYS})`,
      )
      .returning({ id: productEvents.id });
    return res.length;
  }
}
