import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { can } from '../auth/permissions.js';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  housekeepingTasks,
  maintenanceTasks,
  properties,
  tenantMemberships,
  units,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  MAINTENANCE_TRANSITIONS,
  TASK_TRANSITIONS,
  type CreateMaintenanceInput,
  type CreateTaskInput,
  type ListMaintenanceQuery,
  type ListTasksQuery,
  type MaintenanceStatus,
  type TaskStatus,
  type UpdateMaintenanceInput,
  type UpdateTaskInput,
} from './schemas.js';

type Task = typeof housekeepingTasks.$inferSelect;
type Maintenance = typeof maintenanceTasks.$inferSelect;

const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: 'pending',
  assigned: 'assigned',
  in_progress: 'in progress',
  completed: 'completed',
  inspected: 'inspected',
  cancelled: 'cancelled',
};

const invalid = (path: string, message: string) =>
  new ApiError('VALIDATION_FAILED', 'Check the task', [{ path, message }]);

/**
 * Housekeeping and maintenance (playbook Prompt 12).
 *
 * Checkout cleans are created by the database (trigger app_booking_checkout_clean, migration
 * 0009) whenever a booking is confirmed, by any route: the API, a channel import or a webhook.
 * A unique index allows one per booking, so repeated events never add a second task. Staff can
 * also add manual tasks (deep clean, inspection, other) and maintenance requests.
 */
@Injectable()
export class OperationsService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx));
  }

  /** Members who can be given tasks: everyone with operations.write. */
  async assignees(tx: Transaction, actor: Actor) {
    const rows = (
      await tx.execute(sql`
        select u.id, u.display_name as name, m.role
          from tenant_memberships m join users u on u.id = m.user_id
         where m.tenant_id = ${actor.tenantId}
         order by lower(u.display_name)
      `)
    ).rows as { id: string; name: string; role: string }[];
    return rows.filter((r) => can(r.role as Actor['role'], 'operations.write'));
  }

  private async checkAssignee(tx: Transaction, actor: Actor, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx
      .select({ role: tenantMemberships.role })
      .from(tenantMemberships)
      .where(
        and(eq(tenantMemberships.tenantId, actor.tenantId), eq(tenantMemberships.userId, userId)),
      );
    if (!m || !can(m.role, 'operations.write')) {
      throw invalid('assignedToUserId', 'choose a team member who can work on tasks');
    }
  }

  private async unitOf(tx: Transaction, actor: Actor, unitId: string, propertyId?: string) {
    const [u] = await tx
      .select({ id: units.id, propertyId: units.propertyId, status: units.status })
      .from(units)
      .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, unitId)));
    if (!u || (propertyId && u.propertyId !== propertyId)) {
      throw invalid('unitId', propertyId ? 'unit not found in this property' : 'unit not found');
    }
    if (u.status === 'archived') throw invalid('unitId', 'this unit is archived');
    return u;
  }

  // ------------------------------------------------------------------ housekeeping

  private taskSelect(actor: Actor, where: SQL) {
    return sql`
      select h.id, h.task_type as "taskType", h.status, h.due_date::text as "dueDate",
             h.notes, h.booking_id as "bookingId", b.reference as "bookingReference",
             b.status as "bookingStatus", g.full_name as "guestName",
             h.unit_id as "unitId", u.code as "unitCode", u.name as "unitName",
             p.id as "propertyId", p.name as "propertyName",
             h.assigned_to_user_id as "assignedToUserId", au.display_name as "assignedToName",
             h.started_at as "startedAt", h.completed_at as "completedAt",
             h.inspected_at as "inspectedAt", iu.display_name as "inspectedByName",
             h.created_at as "createdAt", h.updated_at as "updatedAt",
             (select min(nb.check_in)::text from bookings nb
               where nb.tenant_id = h.tenant_id and nb.unit_id = h.unit_id
                 and nb.status in ('pending', 'confirmed') and nb.check_in >= h.due_date
                 and nb.id is distinct from h.booking_id) as "nextCheckIn"
        from housekeeping_tasks h
        join units u on u.tenant_id = h.tenant_id and u.id = h.unit_id
        join properties p on p.tenant_id = u.tenant_id and p.id = u.property_id
        left join bookings b on b.tenant_id = h.tenant_id and b.id = h.booking_id
        left join guests g on g.tenant_id = b.tenant_id and g.id = b.guest_id
        left join users au on au.id = h.assigned_to_user_id
        left join users iu on iu.id = h.inspected_by_user_id
       where h.tenant_id = ${actor.tenantId} and ${where}
    `;
  }

  listTasks(actor: Actor, q: ListTasksQuery) {
    return this.run(actor, async (tx) => {
      const conds: SQL[] = [];
      const open = sql`h.status in ('pending', 'assigned', 'in_progress')`;
      const inRange = sql`h.due_date between ${q.from}::date and ${q.to}::date`;
      conds.push(
        q.overdue ? sql`(${inRange} or (${open} and h.due_date < ${q.from}::date))` : inRange,
      );
      // Still to do, plus finished cleans waiting for a supervisor's inspection.
      if (q.status === 'open')
        conds.push(sql`h.status in ('pending', 'assigned', 'in_progress', 'completed')`);
      else if (q.status !== 'all') conds.push(sql`h.status = ${q.status}`);
      if (q.propertyId) conds.push(sql`p.id = ${q.propertyId}`);
      if (q.unitId) conds.push(sql`h.unit_id = ${q.unitId}`);
      if (q.assignee === 'me') conds.push(sql`h.assigned_to_user_id = ${actor.actorUserId}`);
      else if (q.assignee === 'none') conds.push(sql`h.assigned_to_user_id is null`);
      else if (q.assignee) conds.push(sql`h.assigned_to_user_id = ${q.assignee}`);
      const items = (
        await tx.execute(sql`
          ${this.taskSelect(actor, sql.join(conds, sql` and `))}
          order by h.due_date, p.name, u.code, h.created_at
          limit 500
        `)
      ).rows;
      return {
        items,
        assignees: await this.assignees(tx, actor),
        transitions: TASK_TRANSITIONS,
      };
    });
  }

  private async taskView(tx: Transaction, actor: Actor, id: string) {
    const [row] = (await tx.execute(this.taskSelect(actor, sql`h.id = ${id}`))).rows;
    if (!row) throw new ApiError('NOT_FOUND', 'Task not found');
    return row;
  }

  private async loadTask(tx: Transaction, actor: Actor, id: string): Promise<Task> {
    const [t] = await tx
      .select()
      .from(housekeepingTasks)
      .where(and(eq(housekeepingTasks.tenantId, actor.tenantId), eq(housekeepingTasks.id, id)))
      .for('update');
    if (!t) throw new ApiError('NOT_FOUND', 'Task not found');
    return t;
  }

  getTask(actor: Actor, id: string) {
    return this.run(actor, (tx) => this.taskView(tx, actor, id));
  }

  createTask(actor: Actor, input: CreateTaskInput) {
    return this.run(actor, async (tx) => {
      await this.unitOf(tx, actor, input.unitId);
      await this.checkAssignee(tx, actor, input.assignedToUserId);
      const [t] = await tx
        .insert(housekeepingTasks)
        .values({
          tenantId: actor.tenantId,
          unitId: input.unitId,
          taskType: input.taskType,
          status: input.assignedToUserId ? 'assigned' : 'pending',
          dueDate: input.dueDate,
          notes: input.notes ?? null,
          assignedToUserId: input.assignedToUserId ?? null,
          createdByUserId: actor.actorUserId,
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'housekeeping.created',
        entityType: 'housekeeping_task',
        entityId: t!.id,
        after: t,
      });
      return this.taskView(tx, actor, t!.id);
    });
  }

  updateTask(actor: Actor, id: string, input: UpdateTaskInput) {
    return this.run(actor, async (tx) => {
      const before = await this.loadTask(tx, actor, id);
      if (before.status === 'inspected' || before.status === 'cancelled') {
        throw new ApiError('CONFLICT', `An ${STATUS_LABEL[before.status]} task cannot be changed`, {
          reason: 'task_closed',
        });
      }
      if (input.dueDate !== undefined && before.bookingId) {
        throw invalid(
          'dueDate',
          'a checkout clean is due on the check-out date; change the booking',
        );
      }
      if (input.assignedToUserId !== undefined) {
        await this.checkAssignee(tx, actor, input.assignedToUserId);
      }
      const assignee =
        input.assignedToUserId !== undefined ? input.assignedToUserId : before.assignedToUserId;
      // Assigning a pending task marks it assigned; removing the assignee puts it back.
      let status: TaskStatus = before.status;
      if (assignee && status === 'pending') status = 'assigned';
      if (!assignee && status === 'assigned') status = 'pending';
      const [after] = await tx
        .update(housekeepingTasks)
        .set({
          ...(input.dueDate !== undefined && { dueDate: input.dueDate }),
          ...(input.notes !== undefined && { notes: input.notes }),
          assignedToUserId: assignee,
          status,
          updatedAt: new Date(),
        })
        .where(and(eq(housekeepingTasks.tenantId, actor.tenantId), eq(housekeepingTasks.id, id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'housekeeping.updated',
        entityType: 'housekeeping_task',
        entityId: id,
        before,
        after,
      });
      return this.taskView(tx, actor, id);
    });
  }

  changeTaskStatus(actor: Actor, id: string, to: TaskStatus) {
    return this.run(actor, async (tx) => {
      const before = await this.loadTask(tx, actor, id);
      if (before.status === to) return this.taskView(tx, actor, id);
      if (!TASK_TRANSITIONS[before.status].includes(to)) {
        throw new ApiError(
          'CONFLICT',
          `A task that is ${STATUS_LABEL[before.status]} cannot be marked ${STATUS_LABEL[to]}`,
          { reason: 'invalid_transition', allowed: TASK_TRANSITIONS[before.status] },
        );
      }
      if (to === 'assigned' && !before.assignedToUserId) {
        throw invalid('status', 'choose who does the task first');
      }
      if (
        (to === 'inspected' || before.status === 'inspected') &&
        !can(actor.role, 'properties.write')
      ) {
        throw new ApiError(
          'FORBIDDEN',
          'Only an owner, admin or manager can sign off an inspection',
        );
      }
      const now = new Date();
      const [after] = await tx
        .update(housekeepingTasks)
        .set({
          status: to,
          ...(to === 'in_progress' && { startedAt: before.startedAt ?? now, completedAt: null }),
          ...(to === 'completed' && {
            completedAt: before.status === 'inspected' ? before.completedAt : now,
            inspectedAt: null,
            inspectedByUserId: null,
          }),
          ...(to === 'inspected' && { inspectedAt: now, inspectedByUserId: actor.actorUserId }),
          ...((to === 'pending' || to === 'assigned') && { startedAt: null }),
          updatedAt: now,
        })
        .where(and(eq(housekeepingTasks.tenantId, actor.tenantId), eq(housekeepingTasks.id, id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'housekeeping.status_changed',
        entityType: 'housekeeping_task',
        entityId: id,
        before: { status: before.status },
        after: { status: after!.status },
      });
      return this.taskView(tx, actor, id);
    });
  }

  // ------------------------------------------------------------------ maintenance

  private maintenanceSelect(actor: Actor, where: SQL) {
    return sql`
      select m.id, m.title, m.description, m.priority, m.status, m.due_date::text as "dueDate",
             m.property_id as "propertyId", p.name as "propertyName",
             m.unit_id as "unitId", u.code as "unitCode",
             m.assigned_to_user_id as "assignedToUserId", au.display_name as "assignedToName",
             ru.display_name as "reportedByName", m.resolved_at as "resolvedAt",
             m.created_at as "createdAt", m.updated_at as "updatedAt"
        from maintenance_tasks m
        join properties p on p.tenant_id = m.tenant_id and p.id = m.property_id
        left join units u on u.tenant_id = m.tenant_id and u.id = m.unit_id
        left join users au on au.id = m.assigned_to_user_id
        left join users ru on ru.id = m.reported_by_user_id
       where m.tenant_id = ${actor.tenantId} and ${where}
    `;
  }

  listMaintenance(actor: Actor, q: ListMaintenanceQuery) {
    return this.run(actor, async (tx) => {
      const conds: SQL[] = [sql`true`];
      if (q.status === 'open') conds.push(sql`m.status in ('open', 'in_progress')`);
      else if (q.status !== 'all') conds.push(sql`m.status = ${q.status}`);
      if (q.propertyId) conds.push(sql`m.property_id = ${q.propertyId}`);
      const items = (
        await tx.execute(sql`
          ${this.maintenanceSelect(actor, sql.join(conds, sql` and `))}
          order by case m.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end,
                   m.due_date nulls last, m.created_at desc
          limit 500
        `)
      ).rows;
      return {
        items,
        assignees: await this.assignees(tx, actor),
        transitions: MAINTENANCE_TRANSITIONS,
      };
    });
  }

  private async maintenanceView(tx: Transaction, actor: Actor, id: string) {
    const [row] = (await tx.execute(this.maintenanceSelect(actor, sql`m.id = ${id}`))).rows;
    if (!row) throw new ApiError('NOT_FOUND', 'Maintenance request not found');
    return row;
  }

  createMaintenance(actor: Actor, input: CreateMaintenanceInput) {
    return this.run(actor, async (tx) => {
      const [p] = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, input.propertyId)));
      if (!p) throw invalid('propertyId', 'property not found');
      if (input.unitId) await this.unitOf(tx, actor, input.unitId, input.propertyId);
      await this.checkAssignee(tx, actor, input.assignedToUserId);
      const [m] = await tx
        .insert(maintenanceTasks)
        .values({
          tenantId: actor.tenantId,
          propertyId: input.propertyId,
          unitId: input.unitId ?? null,
          title: input.title,
          description: input.description ?? null,
          priority: input.priority,
          dueDate: input.dueDate ?? null,
          assignedToUserId: input.assignedToUserId ?? null,
          reportedByUserId: actor.actorUserId,
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'maintenance.created',
        entityType: 'maintenance_task',
        entityId: m!.id,
        after: m,
      });
      return this.maintenanceView(tx, actor, m!.id);
    });
  }

  updateMaintenance(actor: Actor, id: string, input: UpdateMaintenanceInput) {
    return this.run(actor, async (tx) => {
      const [before] = await tx
        .select()
        .from(maintenanceTasks)
        .where(and(eq(maintenanceTasks.tenantId, actor.tenantId), eq(maintenanceTasks.id, id)))
        .for('update');
      if (!before) throw new ApiError('NOT_FOUND', 'Maintenance request not found');
      const b: Maintenance = before;
      if (input.status && input.status !== b.status) {
        if (!MAINTENANCE_TRANSITIONS[b.status as MaintenanceStatus].includes(input.status)) {
          throw new ApiError(
            'CONFLICT',
            `A ${b.status.replace('_', ' ')} request cannot be marked ${input.status.replace('_', ' ')}`,
            {
              reason: 'invalid_transition',
              allowed: MAINTENANCE_TRANSITIONS[b.status as MaintenanceStatus],
            },
          );
        }
      }
      if (input.unitId) await this.unitOf(tx, actor, input.unitId, b.propertyId);
      if (input.assignedToUserId !== undefined) {
        await this.checkAssignee(tx, actor, input.assignedToUserId);
      }
      const status = input.status ?? b.status;
      const [after] = await tx
        .update(maintenanceTasks)
        .set({
          ...(input.unitId !== undefined && { unitId: input.unitId }),
          ...(input.title !== undefined && { title: input.title }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.priority !== undefined && { priority: input.priority }),
          ...(input.dueDate !== undefined && { dueDate: input.dueDate }),
          ...(input.assignedToUserId !== undefined && { assignedToUserId: input.assignedToUserId }),
          status,
          resolvedAt: status === 'resolved' ? (b.resolvedAt ?? new Date()) : null,
          updatedAt: new Date(),
        })
        .where(and(eq(maintenanceTasks.tenantId, actor.tenantId), eq(maintenanceTasks.id, id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'maintenance.updated',
        entityType: 'maintenance_task',
        entityId: id,
        before: b,
        after,
      });
      return this.maintenanceView(tx, actor, id);
    });
  }
}
