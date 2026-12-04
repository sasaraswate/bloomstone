import { Global, Module } from '@nestjs/common';
import { EmailSettingsController } from './email-settings.controller.js';
import { EmailSettingsService } from './email-settings.service.js';

/** Outgoing email: workspace SMTP settings and the workspace-aware sender. */
@Global()
@Module({
  controllers: [EmailSettingsController],
  providers: [EmailSettingsService],
  exports: [EmailSettingsService],
})
export class EmailModule {}
