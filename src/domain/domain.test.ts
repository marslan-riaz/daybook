import { describe, expect, it } from 'vitest';
import { dayStats, emptyDraft, filterTasks, sortTasks, validateDraft } from './tasks';
import { formatClock, formatMinutes, formatStartTime, shiftDateKey, weekKeys } from './time';
import type { Task } from './types';

const task = (over: Partial<Task>): Task => ({
  id: 'a',
  title: 'T',
  description: '',
  notes: '',
  taskDate: '2026-11-11',
  weekStart: '2026-11-09',
  startTime: null,
  estimatedMinutes: 30,
  actualMinutes: 0,
  priority: 'medium',
  category: '',
  status: 'pending',
  completedAt: null,
  sortOrder: 0,
  timerStartedAt: null,
  seriesId: null,
  occurrenceDate: null,
  source: 'manual',
  agentName: null,
  createdAt: '2026-11-11T00:00:00.000Z',
  updatedAt: '2026-11-11T00:00:00.000Z',
  ...over,
});

describe('time helpers', () => {
  it('formats minutes', () => {
    expect(formatMinutes(0)).toBe('0m');
    expect(formatMinutes(30)).toBe('30m');
    expect(formatMinutes(120)).toBe('2h');
    expect(formatMinutes(85)).toBe('1h 25m');
  });
  it('formats a timer clock', () => {
    expect(formatClock(2538)).toBe('00:42:18');
  });
  it('formats start times in 12-hour form', () => {
    expect(formatStartTime('09:05')).toBe('9:05 AM');
    expect(formatStartTime('14:30')).toBe('2:30 PM');
    expect(formatStartTime('00:00')).toBe('12:00 AM');
    expect(formatStartTime(null)).toBe('');
  });
  it('shifts dates across month ends', () => {
    expect(shiftDateKey('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftDateKey('2026-11-01', -1)).toBe('2026-10-31');
  });
  it('lists a Monday-first week', () => {
    const week = weekKeys('2026-11-11');
    expect(week[0]).toBe('2026-11-09');
    expect(week[6]).toBe('2026-11-15');
  });
});

describe('task rules', () => {
  it('rejects an empty title and negative time', () => {
    expect(validateDraft({ ...emptyDraft('2026-11-11'), title: '  ' })).toHaveLength(1);
    expect(validateDraft({ ...emptyDraft('2026-11-11'), title: 'x', estimatedMinutes: -5 })).toHaveLength(1);
    expect(validateDraft({ ...emptyDraft('2026-11-11'), title: 'x' })).toHaveLength(0);
  });
  it('computes day stats', () => {
    const stats = dayStats([
      task({ id: '1', status: 'completed', actualMinutes: 25 }),
      task({ id: '2', estimatedMinutes: 60 }),
      task({ id: '3' }),
    ]);
    expect(stats).toMatchObject({ total: 3, completed: 1, pending: 2, estimatedMinutes: 120, actualMinutes: 25, percent: 33 });
    expect(dayStats([]).percent).toBe(0);
  });
  it('filters by status', () => {
    const tasks = [task({ id: '1', status: 'completed' }), task({ id: '2' })];
    expect(filterTasks(tasks, 'pending').map((t) => t.id)).toEqual(['2']);
    expect(filterTasks(tasks, 'completed').map((t) => t.id)).toEqual(['1']);
    expect(filterTasks(tasks, 'all')).toHaveLength(2);
  });
  it('sorts by start time with untimed tasks last, and by priority', () => {
    const tasks = [
      task({ id: 'none', sortOrder: 1 }),
      task({ id: 'late', startTime: '14:00', priority: 'urgent', sortOrder: 2 }),
      task({ id: 'early', startTime: '09:00', priority: 'low', sortOrder: 3 }),
    ];
    expect(sortTasks(tasks, 'time').map((t) => t.id)).toEqual(['early', 'late', 'none']);
    expect(sortTasks(tasks, 'priority').map((t) => t.id)).toEqual(['late', 'none', 'early']);
  });
});
