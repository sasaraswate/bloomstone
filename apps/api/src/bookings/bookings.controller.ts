import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { BookingsService } from './bookings.service.js';
import {
  cancelSchema,
  createBookingSchema,
  listBookingsSchema,
  paymentSchema,
  statusChangeSchema,
  updateBookingSchema,
  type CreateBookingInput,
  type ListBookingsQuery,
  type PaymentInput,
  type StatusChangeInput,
  type UpdateBookingInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

/**
 * Reservations (playbook Prompt 6): manual bookings, their lifecycle, money and payment
 * records. Tenant-scoped like every route: AccessGuard checks membership and permission, and
 * every query runs under row-level security. No OTA is connected here.
 */
@Controller('bookings')
export class BookingsController {
  constructor(private readonly svc: BookingsService) {}

  @Get('summary')
  @RequirePermission('bookings.read')
  summary(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.summary(actorOf(a, req));
  }

  @Get('channels')
  @RequirePermission('bookings.read')
  async channels() {
    return { channels: await this.svc.channels() };
  }

  @Post('sample')
  @RequirePermission('bookings.write')
  sample(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.loadSample(actorOf(a, req));
  }

  @Get()
  @RequirePermission('bookings.read')
  list(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listBookingsSchema)) q: ListBookingsQuery,
  ) {
    return this.svc.list(actorOf(a, req), q);
  }

  @Post()
  @RequirePermission('bookings.write')
  create(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createBookingSchema)) body: CreateBookingInput,
  ) {
    return this.svc.create(actorOf(a, req), body);
  }

  @Get(':id')
  @RequirePermission('bookings.read')
  get(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) bookingId: string) {
    return this.svc.get(actorOf(a, req), bookingId);
  }

  @Patch(':id')
  @RequirePermission('bookings.write')
  update(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) bookingId: string,
    @Body(new ZodValidationPipe(updateBookingSchema)) body: UpdateBookingInput,
  ) {
    return this.svc.update(actorOf(a, req), bookingId, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('bookings.write')
  status(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) bookingId: string,
    @Body(new ZodValidationPipe(statusChangeSchema)) body: StatusChangeInput,
  ) {
    return this.svc.changeStatus(actorOf(a, req), bookingId, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('bookings.write')
  cancel(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) bookingId: string,
    @Body(new ZodValidationPipe(cancelSchema)) body: { reason: string },
  ) {
    return this.svc.cancel(actorOf(a, req), bookingId, body.reason);
  }

  @Post(':id/payments')
  @RequirePermission('bookings.write')
  addPayment(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) bookingId: string,
    @Body(new ZodValidationPipe(paymentSchema)) body: PaymentInput,
  ) {
    return this.svc.addPayment(actorOf(a, req), bookingId, body);
  }

  /** Removing a payment record rewrites money history: owners and admins only. */
  @Delete(':id/payments/:paymentId')
  @RequirePermission('finance.write')
  removePayment(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) bookingId: string,
    @Param('paymentId', id) paymentId: string,
  ) {
    return this.svc.removePayment(actorOf(a, req), bookingId, paymentId);
  }
}
