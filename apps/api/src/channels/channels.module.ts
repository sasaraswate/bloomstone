import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module.js';
import { CalendarModule } from '../calendar/calendar.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { ChannelsController, ChannelWebhooksController } from './channels.controller.js';
import { ChannelSyncScheduler } from './channels.scheduler.js';
import { ChannelsService } from './channels.service.js';
import { ChannelSyncService } from './sync.service.js';
import { ChannelWebhooksService } from './webhooks.service.js';

/** Channel connector framework: registry, connections, mapping, sync queue, webhooks. */
@Module({
  imports: [BookingsModule, CalendarModule, PricingModule],
  // The webhook controller is registered first so its literal "webhooks" path wins.
  controllers: [ChannelWebhooksController, ChannelsController],
  providers: [ChannelsService, ChannelSyncService, ChannelSyncScheduler, ChannelWebhooksService],
  exports: [ChannelsService, ChannelSyncService],
})
export class ChannelsModule {}
