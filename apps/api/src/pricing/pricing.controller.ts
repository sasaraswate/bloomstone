import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ApiError } from '../common/errors/api-error.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { competitorTemplate } from './competitor-csv.js';
import { PricingService } from './pricing.service.js';
import {
  applySchema,
  calendarQuerySchema,
  changeSchema,
  createRuleSchema,
  historyQuerySchema,
  profileSchema,
  quoteQuerySchema,
  updateRuleSchema,
  type ApplyInput,
  type ChangeInput,
  type CreateRuleInput,
  type PricingCalendarQuery,
  type ProfileInput,
  type UpdateRuleInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);
const MAX_CSV_BYTES = 2 * 1024 * 1024;

function sendCsv(res: Response, filename: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`\uFEFF${csv}`);
}

/**
 * Dynamic pricing (playbook Prompt 9). Everyone in the workspace can see prices and
 * recommendations; owners, admins and managers change rules and prices. Nothing here
 * publishes to a channel.
 */
@Controller('pricing')
export class PricingController {
  constructor(private readonly svc: PricingService) {}

  @Get('units')
  @RequirePermission('bookings.read')
  units(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.units(actorOf(a, req));
  }

  @Get('calendar')
  @RequirePermission('bookings.read')
  calendar(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(calendarQuerySchema)) q: PricingCalendarQuery,
  ) {
    return this.svc.calendar(actorOf(a, req), q);
  }

  @Get('calendar.csv')
  @RequirePermission('bookings.read')
  async calendarCsv(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(calendarQuerySchema)) q: PricingCalendarQuery,
    @Res() res: Response,
  ) {
    const { unit, csv } = await this.svc.calendarCsv(actorOf(a, req), q);
    const code = unit.code.replace(/[^A-Za-z0-9_-]/g, '');
    sendCsv(res, `prices-${code}-${q.from}-to-${q.to}.csv`, csv);
  }

  @Get('quote')
  @RequirePermission('bookings.read')
  quote(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(quoteQuerySchema))
    q: { unitId: string; checkIn: string; checkOut: string },
  ) {
    return this.svc.quote(actorOf(a, req), q);
  }

  @Get('history')
  @RequirePermission('bookings.read')
  history(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(historyQuerySchema)) q: { unitId: string; date: string },
  ) {
    return this.svc.history(actorOf(a, req), q);
  }

  @Patch('profiles/:unitId')
  @RequirePermission('pricing.write')
  profile(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('unitId', id) unitId: string,
    @Body(new ZodValidationPipe(profileSchema)) body: ProfileInput,
  ) {
    return this.svc.updateProfile(actorOf(a, req), unitId, body);
  }

  /** Shows what a change would do; changes nothing. */
  @Post('preview')
  @HttpCode(200)
  @RequirePermission('pricing.write')
  preview(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(changeSchema)) body: ChangeInput,
  ) {
    return this.svc.preview(actorOf(a, req), body);
  }

  /** Applies a previewed change; refused if the result would differ from `expected`. */
  @Post('apply')
  @HttpCode(200)
  @RequirePermission('pricing.write')
  apply(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(applySchema)) body: ApplyInput,
  ) {
    return this.svc.apply(actorOf(a, req), body);
  }

  @Get('rules')
  @RequirePermission('bookings.read')
  rules(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.listRules(actorOf(a, req));
  }

  @Post('rules')
  @RequirePermission('pricing.write')
  createRule(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createRuleSchema)) body: CreateRuleInput,
  ) {
    return this.svc.createRule(actorOf(a, req), body);
  }

  @Patch('rules/:id')
  @RequirePermission('pricing.write')
  updateRule(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) ruleId: string,
    @Body(new ZodValidationPipe(updateRuleSchema)) body: UpdateRuleInput,
  ) {
    return this.svc.updateRule(actorOf(a, req), ruleId, body);
  }

  @Post('rules/:id/delete')
  @HttpCode(200)
  @RequirePermission('pricing.write')
  deleteRule(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) ruleId: string) {
    return this.svc.deleteRule(actorOf(a, req), ruleId);
  }

  @Post('sample')
  @RequirePermission('pricing.write')
  sample(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.loadSample(actorOf(a, req));
  }

  @Get('competitor-rates/template')
  @RequirePermission('bookings.read')
  template(@Res() res: Response) {
    sendCsv(res, 'competitor-rates-template.csv', competitorTemplate());
  }

  @Get('competitor-rates/summary')
  @RequirePermission('bookings.read')
  competitorSummary(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.competitorSummary(actorOf(a, req));
  }

  /** Body: the CSV file itself, `Content-Type: text/csv`. Rates you are allowed to use only. */
  @Post('competitor-rates')
  @HttpCode(200)
  @RequirePermission('pricing.write')
  importCompetitorRates(@TenantAccess() a: A, @Req() req: AccessRequest, @Body() body: unknown) {
    if (typeof body !== 'string') {
      throw new ApiError('BAD_REQUEST', 'Send the CSV file with Content-Type: text/csv');
    }
    if (Buffer.byteLength(body) > MAX_CSV_BYTES) {
      throw new ApiError('PAYLOAD_TOO_LARGE', 'The file is larger than 2 MB');
    }
    return this.svc.importCompetitorRates(actorOf(a, req), body);
  }
}
