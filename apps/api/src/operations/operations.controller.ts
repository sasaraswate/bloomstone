import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { OperationsService } from './operations.service.js';
import {
  createMaintenanceSchema,
  createTaskSchema,
  listMaintenanceSchema,
  listTasksSchema,
  taskStatusSchema,
  updateMaintenanceSchema,
  updateTaskSchema,
  type CreateMaintenanceInput,
  type CreateTaskInput,
  type ListMaintenanceQuery,
  type ListTasksQuery,
  type TaskStatus,
  type UpdateMaintenanceInput,
  type UpdateTaskInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

/**
 * Housekeeping tasks and maintenance requests (playbook Prompt 12). Everyone can view;
 * owners, admins, managers and operations staff (operations.write) create and update.
 */
@Controller()
export class OperationsController {
  constructor(private readonly svc: OperationsService) {}

  @Get('housekeeping/tasks')
  @RequirePermission('bookings.read')
  listTasks(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listTasksSchema)) q: ListTasksQuery,
  ) {
    return this.svc.listTasks(actorOf(a, req), q);
  }

  @Post('housekeeping/tasks')
  @RequirePermission('operations.write')
  createTask(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createTaskSchema)) body: CreateTaskInput,
  ) {
    return this.svc.createTask(actorOf(a, req), body);
  }

  @Get('housekeeping/tasks/:id')
  @RequirePermission('bookings.read')
  getTask(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) taskId: string) {
    return this.svc.getTask(actorOf(a, req), taskId);
  }

  @Patch('housekeeping/tasks/:id')
  @RequirePermission('operations.write')
  updateTask(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) taskId: string,
    @Body(new ZodValidationPipe(updateTaskSchema)) body: UpdateTaskInput,
  ) {
    return this.svc.updateTask(actorOf(a, req), taskId, body);
  }

  @Post('housekeeping/tasks/:id/status')
  @RequirePermission('operations.write')
  taskStatus(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) taskId: string,
    @Body(new ZodValidationPipe(taskStatusSchema)) body: { status: TaskStatus },
  ) {
    return this.svc.changeTaskStatus(actorOf(a, req), taskId, body.status);
  }

  @Get('maintenance')
  @RequirePermission('bookings.read')
  listMaintenance(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listMaintenanceSchema)) q: ListMaintenanceQuery,
  ) {
    return this.svc.listMaintenance(actorOf(a, req), q);
  }

  @Post('maintenance')
  @RequirePermission('operations.write')
  createMaintenance(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createMaintenanceSchema)) body: CreateMaintenanceInput,
  ) {
    return this.svc.createMaintenance(actorOf(a, req), body);
  }

  @Patch('maintenance/:id')
  @RequirePermission('operations.write')
  updateMaintenance(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) requestId: string,
    @Body(new ZodValidationPipe(updateMaintenanceSchema)) body: UpdateMaintenanceInput,
  ) {
    return this.svc.updateMaintenance(actorOf(a, req), requestId, body);
  }
}
