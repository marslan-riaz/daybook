import { todayKey, weekStartOf } from './time';
import { PRIORITIES, type DateKey, type Priority, type Task, type TaskDraft } from './types';

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export const TITLE_MAX = 200;
const DAY_MINUTES = 24 * 60;

export function emptyDraft(taskDate: DateKey | null = todayKey(), defaultMinutes = 30): TaskDraft {
  return {
    title: '',
    description: '',
    notes: '',
    taskDate,
    weekStart: weekStartOf(taskDate ?? todayKey()),
    startTime: null,
    estimatedMinutes: defaultMinutes,
    actualMinutes: 0,
    priority: 'medium',
    category: '',
  };
}

/** "Manual", or "Agent: Claude" for a task an agent created through the task bridge. */
export const taskSourceLabel = (task: Pick<Task, 'source' | 'agentName'>): string =>
  task.source === 'agent' ? `Agent: ${task.agentName || 'unknown'}` : 'Manual';

export function draftFromTask(task: Task): TaskDraft {
  const { title, description, notes, taskDate, weekStart, startTime, estimatedMinutes, actualMinutes, priority, category } =
    task;
  return { title, description, notes, taskDate, weekStart, startTime, estimatedMinutes, actualMinutes, priority, category };
}

/** Returns a list of human-readable problems; empty means the draft is valid. */
export function validateDraft(draft: TaskDraft): string[] {
  const errors: string[] = [];
  const title = draft.title.trim();
  if (!title) errors.push('Give the task a title.');
  if (title.length > TITLE_MAX) errors.push(`Keep the title under ${TITLE_MAX} characters.`);
  if (draft.taskDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(draft.taskDate)) errors.push('The date is not valid.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.weekStart)) errors.push('The week is not valid.');
  if (draft.startTime !== null && !/^\d{2}:\d{2}$/.test(draft.startTime)) errors.push('The start time is not valid.');
  if (!PRIORITIES.includes(draft.priority)) errors.push('Choose a priority.');
  for (const [label, value] of [
    ['Estimated time', draft.estimatedMinutes],
    ['Actual time', draft.actualMinutes],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) errors.push(`${label} must be zero or more.`);
    else if (value > 7 * DAY_MINUTES) errors.push(`${label} is too large.`);
  }
  return errors;
}

/** Trims text fields so the same clean values go to every storage backend. */
export function normalizeDraft(draft: TaskDraft): TaskDraft {
  return {
    ...draft,
    title: draft.title.trim(),
    category: draft.category.trim(),
    startTime: draft.startTime || null,
    weekStart: draft.taskDate ? weekStartOf(draft.taskDate) : draft.weekStart,
  };
}

/**
 * Keeps `weekStart` in step with `taskDate` when a patch changes the date.
 * Moving to Unscheduled (`taskDate: null`) keeps the week unless one is given.
 */
export function withWeekStart<P extends { taskDate?: DateKey | null; weekStart?: DateKey }>(patch: P): P {
  if (typeof patch.taskDate === 'string') return { ...patch, weekStart: weekStartOf(patch.taskDate) };
  return patch;
}

/**
 * A sort value that places an item between two neighbours (either may be missing).
 * Values are floats, so repeated inserts keep working without renumbering.
 */
export function sortOrderBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return Date.now();
  if (before === undefined) return (after as number) - 1024;
  if (after === undefined) return before + 1024;
  return (before + after) / 2;
}

export type TaskSort = 'time' | 'priority' | 'created';
export type TaskFilter = 'all' | 'pending' | 'completed';

export function filterTasks(tasks: Task[], filter: TaskFilter): Task[] {
  if (filter === 'all') return tasks;
  return tasks.filter((t) => (filter === 'completed') === (t.status === 'completed'));
}

export function sortTasks(tasks: Task[], sort: TaskSort): Task[] {
  const byCreated = (a: Task, b: Task) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
  const sorted = [...tasks];
  if (sort === 'priority') {
    sorted.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byCreated(a, b));
  } else if (sort === 'time') {
    // Tasks without a start time go after timed ones.
    sorted.sort((a, b) => (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') || byCreated(a, b));
  } else {
    sorted.sort(byCreated);
  }
  return sorted;
}

export interface DayStats {
  total: number;
  completed: number;
  pending: number;
  estimatedMinutes: number;
  actualMinutes: number;
  /** 0–100, whole number. */
  percent: number;
}

export function dayStats(tasks: Task[]): DayStats {
  const completed = tasks.filter((t) => t.status === 'completed').length;
  const total = tasks.length;
  return {
    total,
    completed,
    pending: total - completed,
    estimatedMinutes: tasks.reduce((sum, t) => sum + t.estimatedMinutes, 0),
    actualMinutes: tasks.reduce((sum, t) => sum + t.actualMinutes, 0),
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
