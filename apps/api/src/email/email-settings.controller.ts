import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { AllowWhenReadOnly, RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { EmailSettingsService } from './email-settings.service.js';
import { updateEmailSettingsSchema, type UpdateEmailSettingsInput } from './schemas.js';

/** Workspace outgoing-email (SMTP) settings. Owners and admins only. */
@Controller('email-settings')
@AllowWhenReadOnly()
export class EmailSettingsController {
  constructor(private readonly svc: EmailSettingsService) {}

  @Get()
  @RequirePermission('workspace.update')
  get(@TenantAccess() a: TenantRequestAccess, @Req() req: AccessRequest) {
    return this.svc.get(actorOf(a, req));
  }

  @Put()
  @RequirePermission('workspace.update')
  update(
    @TenantAccess() a: TenantRequestAccess,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(updateEmailSettingsSchema)) body: UpdateEmailSettingsInput,
  ) {
    return this.svc.update(actorOf(a, req), body);
  }

  @Delete()
  @HttpCode(204)
  @RequirePermission('workspace.update')
  async remove(@TenantAccess() a: TenantRequestAccess, @Req() req: AccessRequest) {
    await this.svc.remove(actorOf(a, req));
  }

  /** Sends a test email to the signed-in user's own address (never to arbitrary addresses). */
  @Post('test')
  @HttpCode(200)
  @RequirePermission('workspace.update')
  test(@TenantAccess() a: TenantRequestAccess, @Req() req: AccessRequest) {
    return this.svc.test(actorOf(a, req), a.user.email);
  }
}
