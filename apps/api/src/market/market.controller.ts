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
import { z } from 'zod';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess, RequireFeature } from '../auth/decorators.js';
import { ApiError } from '../common/errors/api-error.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { competitorTemplate } from './competitor-csv.js';
import { MarketService } from './market.service.js';
import {
  comparisonQuerySchema,
  createCompetitorSchema,
  listCompetitorsSchema,
  manualRatesSchema,
  ratesQuerySchema,
  updateCompetitorSchema,
  type ComparisonQuery,
  type CreateCompetitorInput,
  type ManualRatesInput,
  type UpdateCompetitorInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);
const MAX_CSV_BYTES = 2 * 1024 * 1024;
const importOptions = z.object({
  dryRun: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

/**
 * Market intelligence (playbook Prompt 10). Everyone can view; owners, admins and managers
 * (pricing.write) add competitors and rates. No route fetches anything from the internet.
 */
@Controller('market')
@RequireFeature('market_intelligence')
export class MarketController {
  constructor(private readonly svc: MarketService) {}

  @Get('competitors')
  @RequirePermission('bookings.read')
  list(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listCompetitorsSchema))
    q: { city?: string; status: 'active' | 'inactive' | 'all' },
  ) {
    return this.svc.listCompetitors(actorOf(a, req), q);
  }

  @Post('competitors')
  @RequirePermission('pricing.write')
  create(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createCompetitorSchema)) body: CreateCompetitorInput,
  ) {
    return this.svc.createCompetitor(actorOf(a, req), body);
  }

  @Get('competitors/:id')
  @RequirePermission('bookings.read')
  get(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) competitorId: string,
    @Query(new ZodValidationPipe(ratesQuerySchema)) q: { from?: string; to?: string },
  ) {
    return this.svc.getCompetitor(actorOf(a, req), competitorId, q);
  }

  @Patch('competitors/:id')
  @RequirePermission('pricing.write')
  update(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) competitorId: string,
    @Body(new ZodValidationPipe(updateCompetitorSchema)) body: UpdateCompetitorInput,
  ) {
    return this.svc.updateCompetitor(actorOf(a, req), competitorId, body);
  }

  @Post('competitors/:id/rates')
  @RequirePermission('pricing.write')
  addRates(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) competitorId: string,
    @Body(new ZodValidationPipe(manualRatesSchema)) body: ManualRatesInput,
  ) {
    return this.svc.addRates(actorOf(a, req), competitorId, body);
  }

  @Get('rates/template')
  @RequirePermission('bookings.read')
  template(@Res() res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="competitor-rates-template.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`\uFEFF${competitorTemplate()}`);
  }

  /** Body: the CSV file, `Content-Type: text/csv`. `?dryRun=true` previews without saving. */
  @Post('rates/import')
  @HttpCode(200)
  @RequirePermission('pricing.write')
  import(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body() body: unknown,
    @Query(new ZodValidationPipe(importOptions)) opts: { dryRun: boolean },
  ) {
    if (typeof body !== 'string') {
      throw new ApiError('BAD_REQUEST', 'Send the CSV file with Content-Type: text/csv');
    }
    if (Buffer.byteLength(body) > MAX_CSV_BYTES) {
      throw new ApiError('PAYLOAD_TOO_LARGE', 'The file is larger than 2 MB');
    }
    return this.svc.importRates(actorOf(a, req), body, opts.dryRun);
  }

  @Get('comparison')
  @RequirePermission('bookings.read')
  comparison(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(comparisonQuerySchema)) q: ComparisonQuery,
  ) {
    return this.svc.comparison(actorOf(a, req), q);
  }

  @Get('providers')
  @RequirePermission('bookings.read')
  providers() {
    return this.svc.providers();
  }
}
