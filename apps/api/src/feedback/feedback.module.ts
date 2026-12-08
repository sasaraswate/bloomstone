import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ProductEventsInterceptor } from '../analytics/product-events.interceptor.js';
import { FeedbackController } from './feedback.controller.js';
import { FeedbackService } from './feedback.service.js';

/** In-app feedback and first-party product analytics (playbook Prompt 16). */
@Module({
  controllers: [FeedbackController],
  providers: [FeedbackService, { provide: APP_INTERCEPTOR, useClass: ProductEventsInterceptor }],
})
export class FeedbackModule {}
