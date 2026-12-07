import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AccessRequest } from '../auth/access.js';
import { Access, PlatformAdmin } from '../auth/decorators.js';
import type { RequestAccess } from '../auth/access.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { AdminService, type AdminActor } from './admin.service.js';
import {
  listTenantsSchema,
  planInputSchema,
  updatePlanSchema,
  updateSubscriptionSchema,
  type ListTenantsQuery,
  type PlanInput,
  type UpdatePlanInput,
  type UpdateSubscriptionInput,
} from './schemas.js';

const id = new ZodValidationPipe(z.uuid());
const admin = (a: RequestAccess, req: AccessRequest): AdminActor => ({
  userId: a.user.id,
  requestId: typeof req.id === 'string' ? req.id : null,
});

/** Super-admin API (docs/BILLING.md). Every route requires a platform admin. */
@Controller('platform')
@PlatformAdmin()
export class AdminController {
  constructor(private readonly svc: AdminService) {}

  @Get('tenants')
  tenants(@Query(new ZodValidationPipe(listTenantsSchema)) q: ListTenantsQuery) {
    return this.svc.listTenants(q);
  }

  @Get('tenants/:id')
  tenant(@Param('id', id) tenantId: string) {
    return this.svc.tenant(tenantId);
  }

  @Patch('tenants/:id/subscription')
  updateSubscription(
    @Access() a: RequestAccess,
    @Req() req: AccessRequest,
    @Param('id', id) tenantId: string,
    @Body(new ZodValidationPipe(updateSubscriptionSchema)) body: UpdateSubscriptionInput,
  ) {
    return this.svc.updateSubscription(admin(a, req), tenantId, body);
  }

  @Get('plans')
  plans() {
    return this.svc.listPlans();
  }

  @Post('plans')
  createPlan(
    @Access() a: RequestAccess,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(planInputSchema)) body: PlanInput,
  ) {
    return this.svc.createPlan(admin(a, req), body);
  }

  @Patch('plans/:id')
  updatePlan(
    @Access() a: RequestAccess,
    @Req() req: AccessRequest,
    @Param('id', id) planId: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) body: UpdatePlanInput,
  ) {
    return this.svc.updatePlan(admin(a, req), planId, body);
  }
}
