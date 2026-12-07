import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { CalendarService } from './calendar.service.js';
import {
  availabilityQuerySchema,
  calendarQuerySchema,
  createBlockSchema,
  updateBlockSchema,
  type AvailabilityQuery,
  type CalendarQuery,
  type CreateBlockInput,
  type UpdateBlockInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

/** Central calendar, availability and inventory blocks (playbook Prompt 7). */
@Controller()
export class CalendarController {
  constructor(private readonly svc: CalendarService) {}

  @Get('calendar')
  @RequirePermission('bookings.read')
  calendar(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(calendarQuerySchema)) q: CalendarQuery,
  ) {
    return this.svc.calendar(actorOf(a, req), q);
  }

  @Get('availability')
  @RequirePermission('bookings.read')
  availability(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(availabilityQuerySchema)) q: AvailabilityQuery,
  ) {
    return this.svc.availability(actorOf(a, req), q);
  }

  @Post('blocks')
  @RequirePermission('calendar.write')
  createBlock(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createBlockSchema)) body: CreateBlockInput,
  ) {
    return this.svc.createBlock(actorOf(a, req), body);
  }

  @Get('blocks/:id')
  @RequirePermission('bookings.read')
  getBlock(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) blockId: string) {
    return this.svc.getBlock(actorOf(a, req), blockId);
  }

  @Patch('blocks/:id')
  @RequirePermission('calendar.write')
  updateBlock(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) blockId: string,
    @Body(new ZodValidationPipe(updateBlockSchema)) body: UpdateBlockInput,
  ) {
    return this.svc.updateBlock(actorOf(a, req), blockId, body);
  }

  @Post('blocks/:id/cancel')
  @HttpCode(200)
  @RequirePermission('calendar.write')
  cancelBlock(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) blockId: string) {
    return this.svc.cancelBlock(actorOf(a, req), blockId);
  }
}
