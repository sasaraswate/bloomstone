import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { assignableRoles, type Role } from '../auth/permissions.js';
import { EmailSettingsService } from '../email/email-settings.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { planLimitMessage } from '../common/errors/all-exceptions.filter.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { Transaction } from '../db/client.js';
import { tenantInvitations, tenantMemberships, tenants, users } from '../db/schema/index.js';
import { withTenant, type TenantContext } from '../db/tenant-context.js';
import type { CreateWorkspaceInput, UpdateWorkspaceInput } from './schemas.js';
import { TenancyRepository, type UserTenant } from './tenancy.repository.js';

export const NEW_WORKSPACE_PLAN = 'starter';
export const INVITATION_DAYS = 7;

/** Actor performing a tenant-scoped action, as verified by AccessGuard. */
export interface Actor extends TenantContext {
  actorUserId: string;
  role: Role;
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function pgCode(e: unknown): string | undefined {
  const c = (e as { cause?: { code?: unknown } })?.cause?.code ?? (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : undefined;
}

export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return `${base || 'workspace'}-${randomBytes(3).toString('hex')}`;
}

@Injectable()
export class TenancyService {
  constructor(
    private readonly repo: TenancyRepository,
    @Inject(ENV) private readonly env: Env,
    private readonly email: EmailSettingsService,
  ) {}

  listUserTenants(userId: string): Promise<UserTenant[]> {
    return this.repo.userTenants(userId);
  }

  // ---------------------------------------------------------------- workspaces

  async createWorkspace(userId: string, input: CreateWorkspaceInput, requestId?: string) {
    const trialDays = this.env.TRIAL_DAYS;
    for (let attempt = 0; attempt < 3; attempt++) {
      const slug = slugify(input.name);
      try {
        const { rows } = await this.repo.db.execute<{ id: string }>(sql`
          select app_create_tenant(${userId}::uuid, ${input.name}, ${slug}, ${input.countryCode},
            ${input.currency}, ${input.timeZone}, ${NEW_WORKSPACE_PLAN}, ${trialDays}::int,
            ${requestId ?? null}) as id`);
        return { id: rows[0]!.id, slug };
      } catch (e) {
        if (pgCode(e) === '23505') continue; // slug collision: try another suffix
        if (pgCode(e) === '23514') {
          throw new ApiError('CONFLICT', 'You have reached the maximum number of workspaces');
        }
        throw e;
      }
    }
    throw new ApiError('CONFLICT', 'Could not create the workspace, please try again');
  }

  async getWorkspace(actor: Actor) {
    return withTenant(this.repo.db, actor, async (tx) => {
      const [t] = await tx.select().from(tenants).where(eq(tenants.id, actor.tenantId));
      if (!t) throw new ApiError('NOT_FOUND', 'Workspace not found');
      return toWorkspace(t);
    });
  }

  async updateWorkspace(actor: Actor, input: UpdateWorkspaceInput) {
    return withTenant(this.repo.db, actor, async (tx, ctx) => {
      const [before] = await tx
        .select()
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId))
        .for('update');
      if (!before) throw new ApiError('NOT_FOUND', 'Workspace not found');
      const [after] = await tx
        .update(tenants)
        .set({
          name: input.name,
          countryCode: input.countryCode,
          defaultCurrency: input.currency,
          defaultTimeZone: input.timeZone,
        })
        .where(eq(tenants.id, ctx.tenantId))
        .returning();
      await recordAudit(tx, ctx, {
        action: 'tenant.updated',
        entityType: 'tenant',
        entityId: ctx.tenantId,
        before: toWorkspace(before),
        after: toWorkspace(after!),
      });
      return toWorkspace(after!);
    });
  }

  // ------------------------------------------------------------------- members

  async listMembers(actor: Actor) {
    return withTenant(this.repo.db, actor, (tx) =>
      tx
        .select({
          membershipId: tenantMemberships.id,
          userId: users.id,
          name: users.displayName,
          email: users.email,
          role: tenantMemberships.role,
          joinedAt: tenantMemberships.createdAt,
        })
        .from(tenantMemberships)
        .innerJoin(users, eq(users.id, tenantMemberships.userId))
        .orderBy(asc(tenantMemberships.createdAt)),
    );
  }

  async changeRole(actor: Actor, membershipId: string, role: Role) {
    return withTenant(this.repo.db, actor, async (tx, ctx) => {
      const target = await this.lockMember(tx, membershipId);
      if (target.userId === actor.actorUserId) {
        throw new ApiError('FORBIDDEN', 'You cannot change your own role');
      }
      this.assertMayManage(actor, target.role);
      if (!assignableRoles(actor.role).includes(role)) {
        throw new ApiError('FORBIDDEN', 'Your role cannot grant this role', { role });
      }
      if (target.role === role) return { ...target, role };
      if (target.role === 'owner') await this.assertAnotherOwner(tx);
      const [updated] = await tx
        .update(tenantMemberships)
        .set({ role })
        .where(eq(tenantMemberships.id, membershipId))
        .returning();
      await recordAudit(tx, ctx, {
        action: 'member.role_changed',
        entityType: 'membership',
        entityId: membershipId,
        before: { userId: target.userId, role: target.role },
        after: { userId: target.userId, role },
      });
      return { membershipId: updated!.id, userId: updated!.userId, role: updated!.role };
    });
  }

  /** Removes a member. Members may also remove themselves (leave), except the last owner. */
  async removeMember(actor: Actor, membershipId: string) {
    await withTenant(this.repo.db, actor, async (tx, ctx) => {
      const target = await this.lockMember(tx, membershipId);
      const self = target.userId === actor.actorUserId;
      if (!self) this.assertMayManage(actor, target.role);
      if (target.role === 'owner') await this.assertAnotherOwner(tx);
      await tx.delete(tenantMemberships).where(eq(tenantMemberships.id, membershipId));
      await recordAudit(tx, ctx, {
        action: self ? 'member.left' : 'member.removed',
        entityType: 'membership',
        entityId: membershipId,
        before: { userId: target.userId, role: target.role },
      });
    });
  }

  async membershipIdOf(actor: Actor): Promise<string> {
    return withTenant(this.repo.db, actor, async (tx) => {
      const [m] = await tx
        .select({ id: tenantMemberships.id })
        .from(tenantMemberships)
        .where(eq(tenantMemberships.userId, actor.actorUserId));
      if (!m) throw new ApiError('NOT_FOUND', 'Membership not found');
      return m.id;
    });
  }

  private async lockMember(tx: Transaction, membershipId: string) {
    const [m] = await tx
      .select({
        id: tenantMemberships.id,
        userId: tenantMemberships.userId,
        role: tenantMemberships.role,
      })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.id, membershipId))
      .for('update');
    if (!m) throw new ApiError('NOT_FOUND', 'Member not found');
    return m;
  }

  private assertMayManage(actor: Actor, targetRole: Role) {
    if (targetRole === 'owner' && actor.role !== 'owner') {
      throw new ApiError('FORBIDDEN', 'Only an owner can change or remove an owner');
    }
  }

  /** Locks all owner rows, so two concurrent demotions cannot both succeed. */
  private async assertAnotherOwner(tx: Transaction) {
    const owners = await tx
      .select({ id: tenantMemberships.id })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.role, 'owner'))
      .for('update');
    if (owners.length < 2) {
      throw new ApiError('CONFLICT', 'A workspace must keep at least one owner');
    }
  }

  // --------------------------------------------------------------- invitations

  async listInvitations(actor: Actor) {
    return withTenant(this.repo.db, actor, (tx) =>
      tx
        .select({
          id: tenantInvitations.id,
          email: tenantInvitations.email,
          role: tenantInvitations.role,
          expiresAt: tenantInvitations.expiresAt,
          createdAt: tenantInvitations.createdAt,
          invitedBy: users.displayName,
        })
        .from(tenantInvitations)
        .innerJoin(users, eq(users.id, tenantInvitations.invitedByUserId))
        .where(
          and(
            isNull(tenantInvitations.acceptedAt),
            isNull(tenantInvitations.revokedAt),
            gt(tenantInvitations.expiresAt, sql`now()`),
          ),
        )
        .orderBy(desc(tenantInvitations.createdAt)),
    );
  }

  /**
   * The plan's user limit counts members plus open invitations, so the owner finds out when
   * inviting rather than when the invitee accepts. (The database enforces the limit on
   * members regardless: migration 0010.)
   */
  private async checkUserLimit(tx: Transaction) {
    const { rows } = await tx.execute<{ plan: string; max_users: number | null; used: number }>(sql`
      select p.name as plan, p.max_users,
             (select count(*)::int from tenant_memberships)
           + (select count(*)::int from tenant_invitations
               where accepted_at is null and revoked_at is null and expires_at > now()) as used
        from subscriptions s join plans p on p.id = s.plan_id
       order by (s.status in ('trialing', 'active', 'past_due')) desc, s.created_at desc
       limit 1`);
    const r = rows[0];
    if (r && r.max_users !== null && r.used >= r.max_users) {
      const details = { limit: 'users' as const, max: r.max_users, plan: r.plan };
      throw new ApiError('PLAN_LIMIT_REACHED', planLimitMessage(details), details);
    }
  }

  async createInvitation(actor: Actor, email: string, role: Exclude<Role, 'owner'>) {
    if (!assignableRoles(actor.role).includes(role)) {
      throw new ApiError('FORBIDDEN', 'Your role cannot grant this role', { role });
    }
    const token = randomBytes(32).toString('base64url');
    const inviteUrl = `${this.env.APP_PUBLIC_URL}/invite/${token}`;

    const result = await withTenant(this.repo.db, actor, async (tx, ctx) => {
      const [member] = await tx
        .select({ id: tenantMemberships.id })
        .from(tenantMemberships)
        .innerJoin(users, eq(users.id, tenantMemberships.userId))
        .where(sql`lower(${users.email}) = ${email}`);
      if (member) throw new ApiError('CONFLICT', 'This person is already a member');
      await this.checkUserLimit(tx);

      // An expired, unused invitation must not block a new one.
      await tx
        .update(tenantInvitations)
        .set({ revokedAt: sql`now()` })
        .where(
          and(
            sql`lower(${tenantInvitations.email}) = ${email}`,
            isNull(tenantInvitations.acceptedAt),
            isNull(tenantInvitations.revokedAt),
            sql`${tenantInvitations.expiresAt} <= now()`,
          ),
        );

      let invitation;
      try {
        [invitation] = await tx
          .insert(tenantInvitations)
          .values({
            tenantId: ctx.tenantId,
            email,
            role,
            tokenHash: hashToken(token),
            invitedByUserId: actor.actorUserId,
            expiresAt: new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000),
          })
          .returning();
      } catch (e) {
        if (pgCode(e) === '23505') {
          throw new ApiError('CONFLICT', 'An invitation is already open for this email');
        }
        throw e;
      }
      await recordAudit(tx, ctx, {
        action: 'invitation.created',
        entityType: 'invitation',
        entityId: invitation!.id,
        after: { email, role, expiresAt: invitation!.expiresAt },
      });
      const [t] = await tx
        .select({ name: tenants.name })
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId));
      return { invitation: invitation!, workspaceName: t?.name ?? 'a workspace' };
    });

    const delivery = await this.email.sendForTenant(actor, {
      to: email,
      subject: `You are invited to ${result.workspaceName} on Bloomstone`,
      text: `You have been invited to join ${result.workspaceName} as ${role}.\n\nAccept the invitation (valid for ${INVITATION_DAYS} days): ${inviteUrl}`,
    });
    const { tokenHash: _omit, ...invitation } = result.invitation;
    return {
      invitation,
      inviteUrl,
      emailSent: delivery.delivered,
      emailError: delivery.error ?? null,
    };
  }

  async revokeInvitation(actor: Actor, id: string) {
    await withTenant(this.repo.db, actor, async (tx, ctx) => {
      const [row] = await tx
        .update(tenantInvitations)
        .set({ revokedAt: sql`now()` })
        .where(
          and(
            eq(tenantInvitations.id, id),
            isNull(tenantInvitations.acceptedAt),
            isNull(tenantInvitations.revokedAt),
          ),
        )
        .returning({ id: tenantInvitations.id, email: tenantInvitations.email });
      if (!row) throw new ApiError('NOT_FOUND', 'Invitation not found');
      await recordAudit(tx, ctx, {
        action: 'invitation.revoked',
        entityType: 'invitation',
        entityId: id,
        before: { email: row.email },
      });
    });
  }

  async previewInvitation(token: string) {
    const { rows } = await this.repo.db.execute<{
      tenant_name: string;
      email: string;
      role: Role;
      state: string;
    }>(sql`select * from app_invitation_preview(${hashToken(token)})`);
    const r = rows[0];
    if (!r) throw new ApiError('NOT_FOUND', 'Invitation not found');
    return { workspaceName: r.tenant_name, email: r.email, role: r.role, state: r.state };
  }

  async acceptInvitation(userId: string, token: string, requestId?: string) {
    const { rows } = await this.repo.db.execute<{
      outcome: string;
      tenant_id: string | null;
      role: Role | null;
    }>(
      sql`select * from app_accept_invitation(${hashToken(token)}, ${userId}::uuid, ${requestId ?? null})`,
    );
    const r = rows[0]!;
    switch (r.outcome) {
      case 'accepted':
      case 'already_member':
        return { workspaceId: r.tenant_id!, outcome: r.outcome };
      case 'email_mismatch':
        throw new ApiError('FORBIDDEN', 'This invitation was sent to a different email address', {
          reason: r.outcome,
        });
      case 'expired':
      case 'revoked':
      case 'used':
        throw new ApiError(
          'CONFLICT',
          `This invitation is ${r.outcome === 'used' ? 'already used' : r.outcome}`,
          {
            reason: r.outcome,
          },
        );
      default:
        throw new ApiError('NOT_FOUND', 'Invitation not found');
    }
  }
}

function toWorkspace(t: typeof tenants.$inferSelect) {
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    status: t.status,
    countryCode: t.countryCode,
    currency: t.defaultCurrency,
    timeZone: t.defaultTimeZone,
    isDemo: t.isDemo,
  };
}
