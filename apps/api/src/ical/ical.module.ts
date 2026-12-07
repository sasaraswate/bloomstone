import { Module } from '@nestjs/common';
import { IcalController, IcalExportController } from './ical.controller.js';
import { FEED_FETCHER, IcalService } from './ical.service.js';
import { IcalScheduler } from './ical.scheduler.js';
import { safeFetchFeed } from './safe-fetch.js';

/** iCal import/export and the sync engine (calendar-only; not an OTA API). */
@Module({
  controllers: [IcalController, IcalExportController],
  providers: [IcalService, IcalScheduler, { provide: FEED_FETCHER, useValue: safeFetchFeed }],
  exports: [IcalService, IcalScheduler],
})
export class IcalModule {}
