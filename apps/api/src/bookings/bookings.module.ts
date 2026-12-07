import { Module } from '@nestjs/common';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { GuestsController } from './guests.controller.js';
import { GuestsService } from './guests.service.js';

/** Reservations: manual bookings, lifecycle, financial breakdown, payment records, history. */
@Module({
  controllers: [BookingsController, GuestsController],
  providers: [BookingsService, GuestsService],
  exports: [BookingsService],
})
export class BookingsModule {}
