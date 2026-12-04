import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';

/**
 * Root module of the modular monolith. Each business area (tenancy, properties,
 * reservations, calendar, channels, pricing, finance, housekeeping,
 * notifications, billing) will be its own Nest module imported here.
 */
@Module({
  controllers: [HealthController],
})
export class AppModule {}
