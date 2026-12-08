import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, and } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import type { DatabaseHandle } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { feedback, users } from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import type { CreateFeedbackInput, ListFeedbackQuery } from './schemas.js';

/** In-app feedback (playbook Prompt 16, docs/launch/FEEDBACK.md). */
@Injectable()
export class FeedbackService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  async create(actor: Actor, input: CreateFeedbackInput) {
    return withTenant(this.db, actor, async (tx) => {
      const [row] = await tx
        .insert(feedback)
        .values({
          tenantId: actor.tenantId,
          userId: actor.actorUserId,
          kind: input.kind,
          rating: input.rating ?? null,
          message: input.message,
          page: input.page,
        })
        .returning({ id: feedback.id, createdAt: feedback.createdAt });
      return { id: row!.id, createdAt: row!.createdAt };
    });
  }

  /** The workspace's own feedback, newest first (owners and admins). */
  async list(actor: Actor, q: ListFeedbackQuery) {
    return withTenant(this.db, actor, async (tx) => {
      const items = await tx
        .select({
          id: feedback.id,
          kind: feedback.kind,
          rating: feedback.rating,
          message: feedback.message,
          page: feedback.page,
          status: feedback.status,
          teamNote: feedback.teamNote,
          createdAt: feedback.createdAt,
          from: users.displayName,
        })
        .from(feedback)
        .innerJoin(users, eq(users.id, feedback.userId))
        .where(
          and(
            eq(feedback.tenantId, actor.tenantId),
            q.status ? eq(feedback.status, q.status) : undefined,
          ),
        )
        .orderBy(desc(feedback.createdAt))
        .limit(q.limit);
      return { items };
    });
  }
}
