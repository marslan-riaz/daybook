import { endOfMonth, startOfMonth, subMonths } from 'date-fns';
import { describeRepeat, typeLabel } from './reminders';
import { PRIORITY_LABEL, taskSourceLabel } from './tasks';
import { fromDateKey, shiftDateKey, toDateKey, weekStartOf } from './time';
import type { CustomReminderType, DateKey, Reminder, Task } from './types';

/**
 * Tables for Export to Excel and CSV. Pure data: the feature layer turns a Table
 * into an .xlsx sheet or CSV text.
 */

export type CellValue = string | number | null;
export type ColumnKind = 'text' | 'date' | 'hours' | 'number';

export interface TableColumn {
  label: string;
  kind: ColumnKind;
  /** Approximate width in characters, for the spreadsheet. */
  width: number;
}

export interface Table {
  name: string;
  columns: TableColumn[];
  rows: CellValue[][];
  /** Optional last row (e.g. hours totals), styled as a total. */
  totals: CellValue[] | null;
}

export interface TaskExportOptions {
  from: DateKey;
  to: DateKey;
  pending: boolean;
  completed: boolean;
  description: boolean;
  notes: boolean;
  /** Adds a second sheet with the reminders due in the range. */
  reminders: boolean;
}

export type RangePreset = 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth';

export const RANGE_PRESET_LABEL: Record<RangePreset, string> = {
  thisWeek: 'This week',
  lastWeek: 'Last week',
  thisMonth: 'This month',
  lastMonth: 'Last month',
};

export function presetRange(preset: RangePreset, today: DateKey): { from: DateKey; to: DateKey } {
  const week = weekStartOf(today);
  const day = fromDateKey(today);
  switch (preset) {
    case 'thisWeek':
      return { from: week, to: shiftDateKey(week, 6) };
    case 'lastWeek':
      return { from: shiftDateKey(week, -7), to: shiftDateKey(week, -1) };
    case 'thisMonth':
      return { from: toDateKey(startOfMonth(day)), to: toDateKey(endOfMonth(day)) };
    case 'lastMonth': {
      const last = subMonths(day, 1);
      return { from: toDateKey(startOfMonth(last)), to: toDateKey(endOfMonth(last)) };
    }
  }
}

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

/** One row per task dated in the range, ordered by date, with an hours total. */
export function taskTable(tasks: Task[], options: TaskExportOptions): Table {
  const chosen = tasks
    .filter((t) => t.taskDate !== null && t.taskDate >= options.from && t.taskDate <= options.to)
    .filter((t) => (t.status === 'completed' ? options.completed : options.pending))
    .sort(
      (a, b) =>
        (a.taskDate ?? '').localeCompare(b.taskDate ?? '') ||
        (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') ||
        a.sortOrder - b.sortOrder,
    );

  const columns: TableColumn[] = [
    { label: 'Date', kind: 'date', width: 12 },
    { label: 'Task', kind: 'text', width: 44 },
    { label: 'Status', kind: 'text', width: 11 },
    { label: 'Priority', kind: 'text', width: 9 },
    { label: 'Category', kind: 'text', width: 16 },
    { label: 'Start time', kind: 'text', width: 10 },
    { label: 'Estimated (h)', kind: 'hours', width: 13 },
    { label: 'Actual (h)', kind: 'hours', width: 11 },
  ];
  if (options.description) columns.push({ label: 'Description', kind: 'text', width: 50 });
  if (options.notes) columns.push({ label: 'Notes', kind: 'text', width: 40 });

  const rows = chosen.map((t) => {
    const row: CellValue[] = [
      t.taskDate,
      t.title,
      t.status === 'completed' ? 'Completed' : 'Pending',
      PRIORITY_LABEL[t.priority],
      t.category,
      t.startTime ?? '',
      hours(t.estimatedMinutes),
      hours(t.actualMinutes),
    ];
    if (options.description) row.push(t.description);
    if (options.notes) row.push(t.notes);
    return row;
  });

  const totals: CellValue[] = columns.map(() => null);
  totals[0] = 'Total';
  totals[1] = `${chosen.length} ${chosen.length === 1 ? 'task' : 'tasks'}`;
  totals[6] = hours(chosen.reduce((sum, t) => sum + t.estimatedMinutes, 0));
  totals[7] = hours(chosen.reduce((sum, t) => sum + t.actualMinutes, 0));

  return { name: 'Tasks', columns, rows, totals };
}

/** Reminders whose next due date is in the range (any status). */
export function reminderTable(reminders: Reminder[], options: Pick<TaskExportOptions, 'from' | 'to'>, customTypes: CustomReminderType[]): Table {
  const STATUS: Record<Reminder['status'], string> = { active: 'Active', paused: 'Paused', replied: 'Got a reply', done: 'Done' };
  const chosen = reminders
    .filter((r) => r.nextDueDate >= options.from && r.nextDueDate <= options.to)
    .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  return {
    name: 'Reminders',
    columns: [
      { label: 'Due', kind: 'date', width: 12 },
      { label: 'Reminder', kind: 'text', width: 44 },
      { label: 'Type', kind: 'text', width: 14 },
      { label: 'Repeat', kind: 'text', width: 26 },
      { label: 'Status', kind: 'text', width: 12 },
      { label: 'Notes', kind: 'text', width: 40 },
    ],
    rows: chosen.map((r) => [
      r.nextDueDate,
      r.title,
      typeLabel(r.type, customTypes),
      describeRepeat(r),
      STATUS[r.status],
      r.notes,
    ]),
    totals: null,
  };
}

/** Every task, for the CSV export (all dates, unscheduled included). */
export function allTasksTable(tasks: Task[]): Table {
  const columns: TableColumn[] = [
    { label: 'Date', kind: 'date', width: 12 },
    { label: 'Week of', kind: 'date', width: 12 },
    { label: 'Task', kind: 'text', width: 44 },
    { label: 'Status', kind: 'text', width: 11 },
    { label: 'Priority', kind: 'text', width: 9 },
    { label: 'Category', kind: 'text', width: 16 },
    { label: 'Start time', kind: 'text', width: 10 },
    { label: 'Estimated (h)', kind: 'hours', width: 13 },
    { label: 'Actual (h)', kind: 'hours', width: 11 },
    { label: 'Completed at', kind: 'text', width: 22 },
    { label: 'Description', kind: 'text', width: 50 },
    { label: 'Notes', kind: 'text', width: 40 },
    { label: 'Source', kind: 'text', width: 18 },
  ];
  const rows = [...tasks]
    .sort((a, b) => (a.taskDate ?? a.weekStart).localeCompare(b.taskDate ?? b.weekStart) || a.sortOrder - b.sortOrder)
    .map((t) => [
      t.taskDate,
      t.weekStart,
      t.title,
      t.status === 'completed' ? 'Completed' : 'Pending',
      PRIORITY_LABEL[t.priority],
      t.category,
      t.startTime ?? '',
      hours(t.estimatedMinutes),
      hours(t.actualMinutes),
      t.completedAt ?? '',
      t.description,
      t.notes,
      taskSourceLabel(t),
    ]);
  return { name: 'Tasks', columns, rows, totals: null };
}

const csvCell = (value: CellValue): string => {
  if (value === null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** RFC 4180 CSV with a header row; CRLF line endings, as Excel expects. */
export function toCsv(table: Table): string {
  const lines = [table.columns.map((c) => csvCell(c.label)), ...table.rows.map((r) => r.map(csvCell))];
  if (table.totals) lines.push(table.totals.map(csvCell));
  return lines.map((cells) => cells.join(',')).join('\r\n') + '\r\n';
}
