import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { Public, RequirePermission, TenantAccess, RequireFeature } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { ChannelSyncScheduler } from './channels.scheduler.js';
import { ChannelsService } from './channels.service.js';
import {
  createAccountSchema,
  credentialsSchema,
  enqueueSchema,
  jobsQuerySchema,
  mappingSchema,
  updateAccountSchema,
  type CreateAccountInput,
  type CredentialsInput,
  type EnqueueInput,
  type MappingInput,
  type UpdateAccountInput,
} from './schemas.js';
import { ChannelWebhooksService } from './webhooks.service.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

/**
 * Channel connections (playbook Prompt 11). Everyone in the workspace can see connections,
 * capabilities and sync logs; owners and admins (channels.manage) connect channels, enter
 * credentials, map listings and start syncs. Credentials are write-only.
 */
@Controller('channels')
@RequireFeature('channel_manager')
export class ChannelsController {
  constructor(
    private readonly svc: ChannelsService,
    private readonly scheduler: ChannelSyncScheduler,
  ) {}

  @Get()
  @RequirePermission('bookings.read')
  overview(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.overview(actorOf(a, req));
  }

  @Post('accounts')
  @RequirePermission('channels.manage')
  create(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createAccountSchema)) body: CreateAccountInput,
  ) {
    return this.svc.createAccount(actorOf(a, req), body);
  }

  @Get('accounts/:id')
  @RequirePermission('bookings.read')
  get(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) accountId: string) {
    return this.svc.getAccount(actorOf(a, req), accountId);
  }

  @Patch('accounts/:id')
  @RequirePermission('channels.manage')
  update(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) accountId: string,
    @Body(new ZodValidationPipe(updateAccountSchema)) body: UpdateAccountInput,
  ) {
    return this.svc.updateAccount(actorOf(a, req), accountId, body);
  }

  @Put('accounts/:id/credentials')
  @RequirePermission('channels.manage')
  async credentials(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) accountId: string,
    @Body(new ZodValidationPipe(credentialsSchema)) body: CredentialsInput,
  ) {
    const r = await this.svc.setCredentials(actorOf(a, req), accountId, body);
    this.scheduler.kick();
    return r;
  }

  @Post('accounts/:id/webhook-secret')
  @RequirePermission('channels.manage')
  rotateWebhookSecret(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) accountId: string,
  ) {
    return this.svc.rotateWebhookSecret(actorOf(a, req), accountId);
  }

  @Post('accounts/:id/jobs')
  @RequirePermission('channels.manage')
  async enqueue(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) accountId: string,
    @Body(new ZodValidationPipe(enqueueSchema)) body: EnqueueInput,
  ) {
    const job = await this.svc.enqueue(actorOf(a, req), accountId, body.type, {
      idempotencyKey: body.idempotencyKey,
      trigger: 'user',
    });
    this.scheduler.kick();
    return job;
  }

  @Put('listings/:id/mapping')
  @RequirePermission('channels.manage')
  mapping(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) listingId: string,
    @Body(new ZodValidationPipe(mappingSchema)) body: MappingInput,
  ) {
    return this.svc.setMapping(actorOf(a, req), listingId, body);
  }

  @Get('jobs')
  @RequirePermission('bookings.read')
  jobs(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(jobsQuerySchema)) q: { accountId?: string; limit: number },
  ) {
    return this.svc.listJobs(actorOf(a, req), q);
  }

  @Get('jobs/:id')
  @RequirePermission('bookings.read')
  job(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) jobId: string) {
    return this.svc.getJob(actorOf(a, req), jobId);
  }

  @Post('jobs/:id/retry')
  @RequirePermission('channels.manage')
  async retry(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) jobId: string) {
    const r = await this.svc.retryJob(actorOf(a, req), jobId);
    this.scheduler.kick();
    return r;
  }
}

/** Public, signature-checked webhook endpoint for channels that send booking events. */
@Controller('channels/webhooks')
export class ChannelWebhooksController {
  constructor(
    private readonly svc: ChannelWebhooksService,
    private readonly scheduler: ChannelSyncScheduler,
  ) {}

  @Post(':accountId')
  @Public()
  @HttpCode(202)
  async receive(
    @Param('accountId') accountId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | undefined>,
  ) {
    const r = await this.svc.receive(accountId, req.rawBody, headers);
    if (r.jobId) this.scheduler.kick();
    return r;
  }
}
