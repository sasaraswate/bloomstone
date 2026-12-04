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
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ApiError } from '../common/errors/api-error.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { MAX_IMPORT_BYTES } from './inventory-csv.js';
import { PropertiesService } from './properties.service.js';
import {
  createAmenitySchema,
  createPhotoSchema,
  createPropertySchema,
  createUnitsSchema,
  importOptionsSchema,
  listPropertiesSchema,
  listUnitsSchema,
  updatePhotoSchema,
  updatePropertySchema,
  updateUnitSchema,
  type CreatePhotoInput,
  type CreatePropertyInput,
  type CreateUnitInput,
  type ListPropertiesQuery,
  type ListUnitsQuery,
  type UpdatePropertyInput,
  type UpdateUnitInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

function sendCsv(res: Response, filename: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  // Byte-order mark so spreadsheet apps read the file as UTF-8 (₹, accents).
  res.send(`\uFEFF${csv}`);
}

/**
 * Properties, units, amenities and photo metadata (playbook Prompt 5). Every route is
 * tenant-scoped: AccessGuard verifies membership and permission, and all queries run inside
 * withTenant (row-level security).
 */
@Controller()
export class PropertiesController {
  constructor(private readonly svc: PropertiesService) {}

  // Static paths first so they are not taken for an :id.
  @Get('properties/summary')
  @RequirePermission('properties.read')
  summary(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.summary(actorOf(a, req));
  }

  @Get('properties/import/template')
  @RequirePermission('properties.read')
  template(@Res() res: Response) {
    sendCsv(res, 'bloomstone-inventory-template.csv', this.svc.csvTemplate());
  }

  @Get('properties/export')
  @RequirePermission('properties.read')
  async export(@TenantAccess() a: A, @Req() req: AccessRequest, @Res() res: Response) {
    const csv = await this.svc.exportCsv(actorOf(a, req));
    sendCsv(res, `inventory-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }

  /** Body: the CSV file itself, `Content-Type: text/csv`. `?dryRun=true` validates only. */
  @Post('properties/import')
  @HttpCode(200)
  @RequirePermission('properties.write')
  async import(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body() body: unknown,
    @Query(new ZodValidationPipe(importOptionsSchema)) opts: { dryRun: boolean },
  ) {
    if (typeof body !== 'string') {
      throw new ApiError('BAD_REQUEST', 'Send the CSV file with Content-Type: text/csv');
    }
    if (Buffer.byteLength(body) > MAX_IMPORT_BYTES) {
      throw new ApiError('PAYLOAD_TOO_LARGE', 'The file is larger than 2 MB');
    }
    return this.svc.importCsv(actorOf(a, req), body, opts.dryRun);
  }

  @Post('properties/sample')
  @RequirePermission('properties.write')
  sample(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.loadSample(actorOf(a, req));
  }

  @Get('properties')
  @RequirePermission('properties.read')
  list(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listPropertiesSchema)) q: ListPropertiesQuery,
  ) {
    return this.svc.listProperties(actorOf(a, req), q);
  }

  @Post('properties')
  @RequirePermission('properties.write')
  create(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createPropertySchema)) body: CreatePropertyInput,
  ) {
    return this.svc.createProperty(actorOf(a, req), body);
  }

  @Get('properties/:id')
  @RequirePermission('properties.read')
  get(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) pid: string) {
    return this.svc.getProperty(actorOf(a, req), pid);
  }

  @Patch('properties/:id')
  @RequirePermission('properties.write')
  update(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) pid: string,
    @Body(new ZodValidationPipe(updatePropertySchema)) body: UpdatePropertyInput,
  ) {
    return this.svc.updateProperty(actorOf(a, req), pid, body);
  }

  @Post('properties/:id/archive')
  @HttpCode(200)
  @RequirePermission('properties.write')
  archive(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) pid: string) {
    return this.svc.archiveProperty(actorOf(a, req), pid);
  }

  @Post('properties/:id/restore')
  @HttpCode(200)
  @RequirePermission('properties.write')
  restore(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) pid: string) {
    return this.svc.restoreProperty(actorOf(a, req), pid);
  }

  /** Change history; shown to the roles that can edit properties. */
  @Get('properties/:id/history')
  @RequirePermission('properties.write')
  history(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) pid: string) {
    return this.svc.history(actorOf(a, req), pid);
  }

  @Post('properties/:id/units')
  @RequirePermission('properties.write')
  createUnits(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) pid: string,
    @Body(new ZodValidationPipe(createUnitsSchema)) body: { units: CreateUnitInput[] },
  ) {
    return this.svc.createUnits(actorOf(a, req), pid, body.units);
  }

  @Post('properties/:id/photos')
  @RequirePermission('properties.write')
  addPhoto(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) pid: string,
    @Body(new ZodValidationPipe(createPhotoSchema)) body: CreatePhotoInput,
  ) {
    return this.svc.addPhoto(actorOf(a, req), pid, body);
  }

  @Get('units')
  @RequirePermission('properties.read')
  units(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listUnitsSchema)) q: ListUnitsQuery,
  ) {
    return this.svc.listUnits(actorOf(a, req), q);
  }

  @Patch('units/:id')
  @RequirePermission('properties.write')
  updateUnit(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) uid: string,
    @Body(new ZodValidationPipe(updateUnitSchema)) body: UpdateUnitInput,
  ) {
    return this.svc.updateUnit(actorOf(a, req), uid, body);
  }

  @Post('units/:id/archive')
  @HttpCode(200)
  @RequirePermission('properties.write')
  archiveUnit(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) uid: string) {
    return this.svc.archiveUnit(actorOf(a, req), uid);
  }

  @Post('units/:id/restore')
  @HttpCode(200)
  @RequirePermission('properties.write')
  restoreUnit(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) uid: string) {
    return this.svc.restoreUnit(actorOf(a, req), uid);
  }

  @Patch('photos/:id')
  @RequirePermission('properties.write')
  updatePhoto(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) phid: string,
    @Body(new ZodValidationPipe(updatePhotoSchema))
    body: { caption?: string | null; sortOrder?: number },
  ) {
    return this.svc.updatePhoto(actorOf(a, req), phid, body);
  }

  @Delete('photos/:id')
  @HttpCode(204)
  @RequirePermission('properties.write')
  async removePhoto(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) phid: string,
  ) {
    await this.svc.removePhoto(actorOf(a, req), phid);
  }

  @Get('amenities')
  @RequirePermission('properties.read')
  amenities(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.svc.amenityCatalogue(actorOf(a, req));
  }

  @Post('amenities')
  @RequirePermission('properties.write')
  createAmenity(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createAmenitySchema)) body: { label: string; category: string },
  ) {
    return this.svc.createAmenity(actorOf(a, req), body);
  }
}
