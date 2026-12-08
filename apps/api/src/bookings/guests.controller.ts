import { Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { GuestsService } from './guests.service.js';

/** Guest privacy requests (docs/SECURITY.md). Owners and admins only. */
@Controller('guests')
export class GuestsController {
  constructor(private readonly svc: GuestsService) {}

  @Post(':id/erase')
  @HttpCode(200)
  @RequirePermission('privacy.manage')
  erase(
    @TenantAccess() a: TenantRequestAccess,
    @Req() req: AccessRequest,
    @Param('id', new ZodValidationPipe(uuidParam)) guestId: string,
  ) {
    return this.svc.erase(actorOf(a, req), guestId);
  }
}
