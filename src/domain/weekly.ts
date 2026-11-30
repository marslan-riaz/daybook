import { sortOrderBetween } from './tasks';
import { shiftDateKey } from './time';
import type { DateKey, Task } from './types';

/** Board column id: a day of the week, or the week's Unscheduled column. */
export type ColumnId = DateKey | typeof UNSCHEDULED;
export const UNSCHEDULED = 'unscheduled';

export type Board = Record<ColumnId, Task[]>;

const bySortOrder = (a: Task, b: Task) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);

/** Groups a week's tasks into Unscheduled plus one column per day, each in board order. */
export function buildBoard(tasks: Task[], days: DateKey[]): Board {
  const board: Board = { [UNSCHEDULED]: [] };
  for (const day of days) board[day] = [];
  for (const task of tasks) {
    const column = task.taskDate ?? UNSCHEDULED;
    board[column]?.push(task);
  }
  for (const column of Object.keys(board)) board[column].sort(bySortOrder);
  return board;
}

export const columnOf = (task: Pick<Task, 'taskDate'>): ColumnId => task.taskDate ?? UNSCHEDULED;

/**
 * Where a dropped task ends up: its new column, date and sort value, based on the
 * neighbours it landed between. Returns null when nothing changed.
 */
export function dropPlacement(
  task: Task,
  column: ColumnId,
  ordered: Task[],
  weekStart: DateKey,
): { taskDate: DateKey | null; weekStart: DateKey; sortOrder: number } | null {
  const index = ordered.findIndex((t) => t.id === task.id);
  if (index === -1) return null;
  const taskDate = column === UNSCHEDULED ? null : column;
  const inThisWeek = task.weekStart >= weekStart && task.weekStart <= shiftDateKey(weekStart, 6);
  const sameColumn = columnOf(task) === column && (taskDate !== null || inThisWeek);
  const before = ordered[index - 1];
  const after = ordered[index + 1];
  // The neighbours already sort around the task: its stored order is still right.
  const stillInPlace = (!before || bySortOrder(before, task) < 0) && (!after || bySortOrder(task, after) < 0);
  if (sameColumn && stillInPlace) return null;
  return { taskDate, weekStart, sortOrder: sortOrderBetween(before?.sortOrder, after?.sortOrder) };
}
