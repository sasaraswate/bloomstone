import { Module } from '@nestjs/common';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';

/** Housekeeping tasks and maintenance requests (playbook Prompt 12). */
@Module({ controllers: [OperationsController], providers: [OperationsService] })
export class OperationsModule {}
