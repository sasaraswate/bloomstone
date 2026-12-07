import { describe, expect, it } from 'vitest';
import { dueLabel, isSameDayTurnover, taskActions, type TaskStatus } from './housekeeping';

const transitions: Record<TaskStatus, TaskStatus[]> = {
  pending: ['assigned', 'in_progress', 'cancelled'],
  assigned: ['pending', 'in_progress', 'cancelled'],
  in_progress: ['completed', 'assigned', 'cancelled'],
  completed: ['inspected', 'in_progress'],
  inspected: ['completed'],
  cancelled: ['pending'],
};

describe('housekeeping helpers', () => {
  it('labels due dates relative to today', () => {
    expect(dueLabel('2026-12-07', '2026-12-07')).toMatch(/^Today · /);
    expect(dueLabel('2026-12-08', '2026-12-07')).toMatch(/^Tomorrow · /);
    expect(dueLabel('2026-12-01', '2026-12-07')).toMatch(/^Overdue · /);
    expect(dueLabel('2026-12-20', '2026-12-07')).not.toMatch(/Today|Tomorrow|Overdue/);
  });

  it('flags same-day turnovers', () => {
    expect(isSameDayTurnover({ dueDate: '2026-12-07', nextCheckIn: '2026-12-07' })).toBe(true);
    expect(isSameDayTurnover({ dueDate: '2026-12-07', nextCheckIn: '2026-12-09' })).toBe(false);
    expect(isSameDayTurnover({ dueDate: '2026-12-07', nextCheckIn: null })).toBe(false);
  });

  it('offers only the actions a person can take', () => {
    // "Assigned" is set by choosing a person, not by a button.
    expect(taskActions({ status: 'pending', assignedToUserId: null }, transitions, true)).toEqual([
      'in_progress',
      'cancelled',
    ]);
    expect(taskActions({ status: 'assigned', assignedToUserId: 'u' }, transitions, true)).toEqual([
      'in_progress',
      'cancelled',
    ]);
    expect(
      taskActions({ status: 'in_progress', assignedToUserId: 'u' }, transitions, true),
    ).toEqual(['completed', 'assigned', 'cancelled']);
    // Inspection is for owners, admins and managers.
    expect(taskActions({ status: 'completed', assignedToUserId: 'u' }, transitions, false)).toEqual(
      ['in_progress'],
    );
    expect(taskActions({ status: 'inspected', assignedToUserId: 'u' }, transitions, false)).toEqual(
      [],
    );
    expect(taskActions({ status: 'inspected', assignedToUserId: 'u' }, transitions, true)).toEqual([
      'completed',
    ]);
  });
});
