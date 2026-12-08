import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { AllowWhenReadOnly, RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { FeedbackService } from './feedback.service.js';
import {
  createFeedbackSchema,
  listFeedbackSchema,
  type CreateFeedbackInput,
  type ListFeedbackQuery,
} from './schemas.js';

/** In-app feedback. Every member can send it; owners and admins see their workspace's. */
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly svc: FeedbackService) {}

  @Post()
  @RequirePermission('feedback.send')
  @AllowWhenReadOnly() // a lapsed workspace can still tell us what went wrong
  create(
    @TenantAccess() a: TenantRequestAccess,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createFeedbackSchema)) body: CreateFeedbackInput,
  ) {
    return this.svc.create(actorOf(a, req), body);
  }

  @Get()
  @RequirePermission('feedback.read')
  list(
    @TenantAccess() a: TenantRequestAccess,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listFeedbackSchema)) q: ListFeedbackQuery,
  ) {
    return this.svc.list(actorOf(a, req), q);
  }
}
