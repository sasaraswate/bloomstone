import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { Public, RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ApiError } from '../common/errors/api-error.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { IcalService } from './ical.service.js';
import {
  createExportFeedSchema,
  createImportFeedSchema,
  updateImportFeedSchema,
  type CreateExportFeedInput,
  type CreateImportFeedInput,
  type UpdateImportFeedInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

/**
 * iCal calendar links (playbook Prompt 8). Calendar-only: imports create "external" blocks,
 * exports publish dates as "Not available". Feed URLs are never returned after saving.
 */
@Controller('calendar-feeds')
export class IcalController {
  constructor(private readonly svc: IcalService) {}

  @Get()
  @RequirePermission('bookings.read')
  list(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.list(actorOf(a, req));
  }

  @Post('import')
  @RequirePermission('channels.manage')
  createImport(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createImportFeedSchema)) body: CreateImportFeedInput,
  ) {
    return this.svc.createImport(actorOf(a, req), body);
  }

  @Post('export')
  @RequirePermission('channels.manage')
  createExport(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createExportFeedSchema)) body: CreateExportFeedInput,
  ) {
    return this.svc.createExport(actorOf(a, req), body);
  }

  @Patch(':id')
  @RequirePermission('channels.manage')
  update(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) feedId: string,
    @Body(new ZodValidationPipe(updateImportFeedSchema)) body: UpdateImportFeedInput,
  ) {
    return this.svc.updateImport(actorOf(a, req), feedId, body);
  }

  @Get(':id/runs')
  @RequirePermission('bookings.read')
  runs(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) feedId: string) {
    return this.svc.runs(actorOf(a, req), feedId);
  }

  @Post(':id/sync')
  @HttpCode(200)
  @RequirePermission('calendar.write')
  sync(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) feedId: string) {
    return this.svc.syncNow(actorOf(a, req), feedId);
  }

  @Post(':id/rotate')
  @HttpCode(200)
  @RequirePermission('channels.manage')
  rotate(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) feedId: string) {
    return this.svc.rotateExport(actorOf(a, req), feedId);
  }

  @Post(':id/remove')
  @HttpCode(200)
  @RequirePermission('channels.manage')
  remove(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) feedId: string) {
    return this.svc.remove(actorOf(a, req), feedId);
  }
}

/** Public export link read by other sites: GET /api/v1/ical/<secret>.ics */
@Controller('ical')
export class IcalExportController {
  constructor(private readonly svc: IcalService) {}

  @Get(':file')
  @Public()
  async feed(@Param('file') file: string, @Res({ passthrough: true }) res: Response) {
    const m = /^([A-Za-z0-9_-]{32})\.ics$/.exec(file);
    const body = m ? await this.svc.renderExport(m[1]!) : null;
    if (body === null) throw new ApiError('NOT_FOUND', 'Calendar not found');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="availability.ics"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    return body;
  }
}
