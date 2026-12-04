import { Global, Module } from '@nestjs/common';
import { TenancyController } from './tenancy.controller.js';
import { TenancyRepository } from './tenancy.repository.js';
import { TenancyService } from './tenancy.service.js';

/** Workspaces (tenants), memberships, roles and invitations. */
@Global()
@Module({
  controllers: [TenancyController],
  providers: [TenancyRepository, TenancyService],
  exports: [TenancyRepository, TenancyService],
})
export class TenancyModule {}
