/** Housekeeping tasks and maintenance requests (data from /api/v1/housekeeping, /maintenance). */

export const HOUSEKEEPING_TABS = [
  ['/housekeeping', 'Cleaning tasks'],
  ['/housekeeping/maintenance', 'Maintenance'],
] as const;

export type TaskStatus =
  'pending' | 'assigned' | 'in_progress' | 'completed' | 'inspected' | 'cancelled';
export type TaskType = 'checkout_clean' | 'deep_clean' | 'inspection' | 'other';

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'To do',
  assigned: 'Assigned',
  in_progress: 'In progress',
  completed: 'Done',
  inspected: 'Inspected',
  cancelled: 'Cancelled',
};

export const TASK_STATUS_VARIANTS: Record<
  TaskStatus,
  'default' | 'outline' | 'primary' | 'success' | 'warning' | 'destructive'
> = {
  pending: 'warning',
  assigned: 'primary',
  in_progress: 'primary',
  completed: 'success',
  inspected: 'success',
  cancelled: 'outline',
};

/** Button text for moving a task to a status. */
export const TASK_ACTIONS: Record<TaskStatus, string> = {
  pending: 'Back to to-do',
  assigned: 'Pause',
  in_progress: 'Start',
  completed: 'Mark done',
  inspected: 'Inspected',
  cancelled: 'Cancel task',
};

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  checkout_clean: 'Checkout clean',
  deep_clean: 'Deep clean',
  inspection: 'Inspection',
  other: 'Other task',
};

export interface Task {
  id: string;
  taskType: TaskType;
  status: TaskStatus;
  dueDate: string;
  notes: string | null;
  bookingId: string | null;
  bookingReference: string | null;
  bookingStatus: string | null;
  guestName: string | null;
  unitId: string;
  unitCode: string;
  unitName: string;
  propertyId: string;
  propertyName: string;
  assignedToUserId: string | null;
  assignedToName: string | null;
  startedAt: string | null;
  completedAt: string | null;
  inspectedAt: string | null;
  inspectedByName: string | null;
  nextCheckIn: string | null;
}

export interface Assignee {
  id: string;
  name: string;
  role: string;
}

export interface TaskList {
  items: Task[];
  assignees: Assignee[];
  transitions: Record<TaskStatus, TaskStatus[]>;
}

export type MaintenanceStatus = 'open' | 'in_progress' | 'resolved' | 'cancelled';
export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export const MAINTENANCE_STATUS_LABELS: Record<MaintenanceStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  cancelled: 'Cancelled',
};
export const MAINTENANCE_ACTIONS: Record<MaintenanceStatus, string> = {
  open: 'Reopen',
  in_progress: 'Start',
  resolved: 'Resolve',
  cancelled: 'Cancel',
};
export const PRIORITY_LABELS: Record<Priority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};
export const PRIORITY_VARIANTS: Record<
  Priority,
  'outline' | 'default' | 'warning' | 'destructive'
> = {
  low: 'outline',
  medium: 'default',
  high: 'warning',
  urgent: 'destructive',
};

export interface MaintenanceRequest {
  id: string;
  title: string;
  description: string | null;
  priority: Priority;
  status: MaintenanceStatus;
  dueDate: string | null;
  propertyId: string;
  propertyName: string;
  unitId: string | null;
  unitCode: string | null;
  assignedToUserId: string | null;
  assignedToName: string | null;
  reportedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface MaintenanceList {
  items: MaintenanceRequest[];
  assignees: Assignee[];
  transitions: Record<MaintenanceStatus, MaintenanceStatus[]>;
}

/** "Today", "Tomorrow", "Overdue · 3 Dec" … for a due date. */
export function dueLabel(due: string, today: string): string {
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
  const date = new Date(`${due}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  if (days === 0) return `Today · ${date}`;
  if (days === 1) return `Tomorrow · ${date}`;
  if (days < 0) return `Overdue · ${date}`;
  return date;
}

/** A guest arrives the same day the clean is due: the clean must be finished before check-in. */
export const isSameDayTurnover = (t: Pick<Task, 'dueDate' | 'nextCheckIn'>) =>
  t.nextCheckIn !== null && t.nextCheckIn === t.dueDate;

/** Actions shown for a task: its allowed transitions, minus "assigned" (set by choosing a person). */
export function taskActions(
  t: Pick<Task, 'status' | 'assignedToUserId'>,
  transitions: Record<TaskStatus, TaskStatus[]>,
  canInspect: boolean,
): TaskStatus[] {
  return (transitions[t.status] ?? []).filter((to) => {
    if (to === 'assigned') return t.status === 'in_progress' && Boolean(t.assignedToUserId);
    if (to === 'pending' && t.status === 'assigned') return false;
    if ((to === 'inspected' || t.status === 'inspected') && !canInspect) return false;
    return true;
  });
}
