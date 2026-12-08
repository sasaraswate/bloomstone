import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { BetaService } from './beta.service.js';

/** Super-admin (platform operator) screens. */
@Module({
  imports: [BillingModule],
  controllers: [AdminController],
  providers: [AdminService, BetaService],
  exports: [BetaService],
})
export class PlatformModule {}
