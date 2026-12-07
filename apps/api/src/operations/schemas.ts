import { z } from 'zod';
import { isoDate } from '../bookings/schemas.js';

export const TASK_STATUSES = [
  'pending',
  'assigned',
  'in_progress',
  'completed',
  'inspected',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/**
 * Housekeeping status flow (playbook Prompt 12). "assigned" needs an assignee; inspection is a
 * supervisor's check (owner, admin or manager).
 */
export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  pending: ['assigned', 'in_progress', 'cancelled'],
  assigned: ['pending', 'in_progress', 'cancelled'],
  in_progress: ['completed', 'assigned', 'cancelled'],
  completed: ['inspected', 'in_progress'],
  inspected: ['completed'],
  cancelled: ['pending'],
};

export const MANUAL_TASK_TYPES = ['deep_clean', 'inspection', 'other'] as const;
export const TASK_TYPES = ['checkout_clean', ...MANUAL_TASK_TYPES] as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const listTasksSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    propertyId: z.uuid().optional(),
    unitId: z.uuid().optional(),
    /** "open": still to do, or done and waiting for inspection (not inspected or cancelled). */
    status: z.enum(['open', 'all', ...TASK_STATUSES]).default('open'),
    /** A member id, "me" or "none" (unassigned). */
    assignee: z.union([z.uuid(), z.enum(['me', 'none'])]).optional(),
    /** Also list unfinished tasks due before `from`. */
    overdue: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
  })
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'must be on or after from' })
  .refine(
    (v) => (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 <= 92,
    { path: ['to'], message: 'at most 93 days' },
  );
export type ListTasksQuery = z.infer<typeof listTasksSchema>;

export const createTaskSchema = z
  .object({
    unitId: z.uuid(),
    taskType: z.enum(MANUAL_TASK_TYPES),
    dueDate: isoDate,
    notes: optionalText(1000),
    assignedToUserId: z.uuid().nullable().optional(),
  })
  .strict();
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z
  .object({
    dueDate: isoDate.optional(),
    notes: optionalText(1000),
    assignedToUserId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const taskStatusSchema = z.object({ status: z.enum(TASK_STATUSES) }).strict();

export const MAINTENANCE_STATUSES = ['open', 'in_progress', 'resolved', 'cancelled'] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];
export const MAINTENANCE_TRANSITIONS: Record<MaintenanceStatus, MaintenanceStatus[]> = {
  open: ['in_progress', 'resolved', 'cancelled'],
  in_progress: ['open', 'resolved', 'cancelled'],
  resolved: ['open'],
  cancelled: ['open'],
};
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

export const listMaintenanceSchema = z.object({
  status: z.enum(['open', 'all', ...MAINTENANCE_STATUSES]).default('open'),
  propertyId: z.uuid().optional(),
});
export type ListMaintenanceQuery = z.infer<typeof listMaintenanceSchema>;

export const createMaintenanceSchema = z
  .object({
    propertyId: z.uuid(),
    unitId: z.uuid().nullable().optional(),
    title: z.string().trim().min(1, 'enter a title').max(160),
    description: optionalText(2000),
    priority: z.enum(PRIORITIES).default('medium'),
    dueDate: isoDate.nullable().optional(),
    assignedToUserId: z.uuid().nullable().optional(),
  })
  .strict();
export type CreateMaintenanceInput = z.infer<typeof createMaintenanceSchema>;

export const updateMaintenanceSchema = z
  .object({
    unitId: z.uuid().nullable().optional(),
    title: z.string().trim().min(1, 'enter a title').max(160).optional(),
    description: optionalText(2000),
    priority: z.enum(PRIORITIES).optional(),
    dueDate: isoDate.nullable().optional(),
    assignedToUserId: z.uuid().nullable().optional(),
    status: z.enum(MAINTENANCE_STATUSES).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type UpdateMaintenanceInput = z.infer<typeof updateMaintenanceSchema>;
