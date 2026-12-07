import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { AllowWhenReadOnly, Public, RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { BillingWebhooksService } from './billing-webhooks.service.js';
import { BillingService } from './billing.service.js';
import { changePlanSchema, type ChangePlanInput } from './schemas.js';

/** Workspace billing (docs/BILLING.md). Usable while the workspace is read-only. */
@Controller('billing')
@AllowWhenReadOnly()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @RequirePermission('billing.read')
  overview(@TenantAccess() a: TenantRequestAccess, @Req() req: AccessRequest) {
    return this.billing.overview(actorOf(a, req));
  }

  /** Switch plan during the free trial (no payment). */
  @Post('plan')
  @HttpCode(200)
  @RequirePermission('billing.manage')
  changePlan(
    @TenantAccess() a: TenantRequestAccess,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(changePlanSchema)) body: ChangePlanInput,
  ) {
    return this.billing.changePlan(actorOf(a, req), body);
  }

  /** Start paying for a plan: returns the provider's hosted payment page. */
  @Post('checkout')
  @RequirePermission('billing.manage')
  checkout(
    @TenantAccess() a: TenantRequestAccess,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(changePlanSchema)) body: ChangePlanInput,
  ) {
    return this.billing.checkout(actorOf(a, req), body);
  }

  @Post('cancel')
  @HttpCode(200)
  @RequirePermission('billing.manage')
  cancel(@TenantAccess() a: TenantRequestAccess, @Req() req: AccessRequest) {
    return this.billing.cancel(actorOf(a, req));
  }

  @Post('resume')
  @HttpCode(200)
  @RequirePermission('billing.manage')
  resume(@TenantAccess() a: TenantRequestAccess, @Req() req: AccessRequest) {
    return this.billing.resumeTrial(actorOf(a, req));
  }
}

/** Payment-provider webhooks: public, but every request must carry a valid signature. */
@Controller('billing/webhooks')
export class BillingWebhooksController {
  constructor(private readonly webhooks: BillingWebhooksService) {}

  @Post(':provider')
  @Public()
  @HttpCode(200)
  receive(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | undefined>,
  ) {
    return this.webhooks.receive(provider, req.rawBody, headers);
  }
}
