import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  TENANT_COOKIE,
  TENANT_HEADER,
  type AccessRequest,
  type RequestAccess,
} from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import {
  Access,
  AllowWhenReadOnly,
  Public,
  RequirePermission,
  TenantAccess,
} from '../auth/decorators.js';
import { featureMap } from '../billing/entitlements.js';
import { computeStanding } from '../billing/standing.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import { TenancyRepository } from './tenancy.repository.js';
import { permissionsFor } from '../auth/permissions.js';
import { ApiError } from '../common/errors/api-error.js';
import { parseCookies } from '../common/http/cookies.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  createWorkspaceSchema,
  invitationTokenSchema,
  selectWorkspaceSchema,
  updateMemberSchema,
  updateWorkspaceSchema,
  uuidParam,
  type CreateWorkspaceInput,
  type UpdateWorkspaceInput,
} from './schemas.js';
import { TenancyService } from './tenancy.service.js';

type Tenant = TenantRequestAccess;
const actor = actorOf;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

// Workspace settings and members stay usable when a lapsed subscription makes the workspace
// read-only (docs/BILLING.md).
@Controller()
@AllowWhenReadOnly()
export class TenancyController {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly repo: TenancyRepository,
    private readonly platform: PlatformRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The signed-in user, their workspaces and the current one (if any). */
  @Get('me')
  async me(@Access() access: RequestAccess, @Req() req: AccessRequest) {
    const workspaces = await this.tenancy.listUserTenants(access.user.id);
    const header = req.headers[TENANT_HEADER];
    const requested =
      (Array.isArray(header) ? header[0] : header) ??
      parseCookies(req.headers.cookie)[TENANT_COOKIE];
    const current =
      workspaces.find((w) => w.tenantId === requested) ??
      (workspaces.length === 1 ? workspaces[0] : undefined);
    const [ctx, isPlatformAdmin] = await Promise.all([
      current ? this.repo.accessContext(current.tenantId, access.user.id) : null,
      this.platform.isPlatformAdmin(access.user.id),
    ]);
    return {
      user: access.user,
      isPlatformAdmin,
      workspaces: workspaces.map((w) => ({
        id: w.tenantId,
        name: w.name,
        role: w.role,
        isDemo: w.isDemo,
      })),
      currentWorkspace: current
        ? {
            id: current.tenantId,
            name: current.name,
            role: current.role,
            permissions: permissionsFor(current.role),
            billing: ctx
              ? {
                  planCode: ctx.planCode,
                  planName: ctx.planName,
                  features: featureMap(ctx.features),
                  standing: computeStanding(ctx.subscription),
                }
              : null,
          }
        : null,
    };
  }

  @Post('workspaces')
  async createWorkspace(
    @Access() access: RequestAccess,
    @Body(new ZodValidationPipe(createWorkspaceSchema)) body: CreateWorkspaceInput,
    @Req() req: AccessRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const created = await this.tenancy.createWorkspace(
      access.user.id,
      body,
      typeof req.id === 'string' ? req.id : undefined,
    );
    this.setTenantCookie(res, created.id);
    return { workspace: { id: created.id, slug: created.slug, name: body.name } };
  }

  /** Switch workspace. Membership is verified; the cookie is only a remembered choice. */
  @Post('workspaces/select')
  @HttpCode(200)
  async select(
    @Access() access: RequestAccess,
    @Body(new ZodValidationPipe(selectWorkspaceSchema)) body: { workspaceId: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const workspaces = await this.tenancy.listUserTenants(access.user.id);
    if (!workspaces.some((w) => w.tenantId === body.workspaceId)) {
      throw new ApiError('FORBIDDEN', 'You do not have access to this workspace');
    }
    this.setTenantCookie(res, body.workspaceId);
    return { workspaceId: body.workspaceId };
  }

  @Get('workspace')
  @RequirePermission('workspace.read')
  getWorkspace(@TenantAccess() a: Tenant, @Req() req: AccessRequest) {
    return this.tenancy.getWorkspace(actor(a, req));
  }

  @Patch('workspace')
  @RequirePermission('workspace.update')
  updateWorkspace(
    @TenantAccess() a: Tenant,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(updateWorkspaceSchema)) body: UpdateWorkspaceInput,
  ) {
    return this.tenancy.updateWorkspace(actor(a, req), body);
  }

  @Get('members')
  @RequirePermission('members.read')
  async members(@TenantAccess() a: Tenant, @Req() req: AccessRequest) {
    return { members: await this.tenancy.listMembers(actor(a, req)) };
  }

  @Patch('members/:id')
  @RequirePermission('members.manage')
  changeRole(
    @TenantAccess() a: Tenant,
    @Req() req: AccessRequest,
    @Param('id', new ZodValidationPipe(uuidParam)) id: string,
    @Body(new ZodValidationPipe(updateMemberSchema)) body: { role: Tenant['tenant']['role'] },
  ) {
    return this.tenancy.changeRole(actor(a, req), id, body.role);
  }

  /** Leave the current workspace (any role; the last owner cannot leave). */
  @Delete('members/me')
  @HttpCode(204)
  @RequirePermission('workspace.read')
  async leave(
    @TenantAccess() a: Tenant,
    @Req() req: AccessRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const act = actor(a, req);
    await this.tenancy.removeMember(act, await this.tenancy.membershipIdOf(act));
    res.clearCookie(TENANT_COOKIE, { path: '/' });
  }

  @Delete('members/:id')
  @HttpCode(204)
  @RequirePermission('members.manage')
  async remove(
    @TenantAccess() a: Tenant,
    @Req() req: AccessRequest,
    @Param('id', new ZodValidationPipe(uuidParam)) id: string,
  ) {
    await this.tenancy.removeMember(actor(a, req), id);
  }

  @Get('invitations')
  @RequirePermission('members.manage')
  async invitations(@TenantAccess() a: Tenant, @Req() req: AccessRequest) {
    return { invitations: await this.tenancy.listInvitations(actor(a, req)) };
  }

  @Post('invitations')
  @RequirePermission('members.manage')
  invite(
    @TenantAccess() a: Tenant,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createInvitationSchema))
    body: { email: string; role: Exclude<Tenant['tenant']['role'], 'owner'> },
  ) {
    return this.tenancy.createInvitation(actor(a, req), body.email, body.role);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @RequirePermission('members.manage')
  async revoke(
    @TenantAccess() a: Tenant,
    @Req() req: AccessRequest,
    @Param('id', new ZodValidationPipe(uuidParam)) id: string,
  ) {
    await this.tenancy.revokeInvitation(actor(a, req), id);
  }

  /** Public: the invitation page shows which workspace the link is for before sign-in. */
  @Public()
  @Get('invitations/preview')
  preview(@Query('token', new ZodValidationPipe(invitationTokenSchema)) token: string) {
    return this.tenancy.previewInvitation(token);
  }

  @Post('invitations/accept')
  @HttpCode(200)
  async accept(
    @Access() access: RequestAccess,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(acceptInvitationSchema)) body: { token: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.tenancy.acceptInvitation(
      access.user.id,
      body.token,
      typeof req.id === 'string' ? req.id : undefined,
    );
    this.setTenantCookie(res, result.workspaceId);
    return result;
  }

  private setTenantCookie(res: Response, tenantId: string) {
    res.cookie(TENANT_COOKIE, tenantId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.APP_PUBLIC_URL.startsWith('https://'),
      path: '/',
      maxAge: ONE_YEAR_MS,
    });
  }
}
