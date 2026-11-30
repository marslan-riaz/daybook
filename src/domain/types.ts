/** Core domain types. Nothing in this folder may import from UI, data or platform code. */

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export type TaskStatus = 'pending' | 'completed';

/** Local calendar date, `YYYY-MM-DD`. */
export type DateKey = string;

export interface Task {
  id: string;
  title: string;
  description: string;
  notes: string;
  /** `null` means a weekly task that is not assigned to a day yet. */
  taskDate: DateKey | null;
  /** First day of the task's week. Derived from `taskDate`; for unscheduled tasks it picks the week. */
  weekStart: DateKey;
  /** `HH:mm`, optional. */
  startTime: string | null;
  estimatedMinutes: number;
  actualMinutes: number;
  priority: Priority;
  category: string;
  status: TaskStatus;
  completedAt: string | null;
  sortOrder: number;
  /** ISO timestamp while the start/stop timer is running. */
  timerStartedAt: string | null;
  /** The repeating series this task is an occurrence of, if any. */
  seriesId: string | null;
  /** The date the series produced this occurrence for. Kept when the task is moved. */
  occurrenceDate: DateKey | null;
  createdAt: string;
  updatedAt: string;
}

/** Fields a user fills in when creating or editing a task. */
export interface TaskDraft {
  title: string;
  description: string;
  notes: string;
  taskDate: DateKey | null;
  /** Used only when `taskDate` is null; otherwise recomputed from the date. */
  weekStart: DateKey;
  startTime: string | null;
  estimatedMinutes: number;
  actualMinutes: number;
  priority: Priority;
  category: string;
}

export type TaskPatch = Partial<
  TaskDraft & Pick<Task, 'status' | 'completedAt' | 'sortOrder' | 'timerStartedAt' | 'seriesId' | 'occurrenceDate'>
>;

/** How a task repeats. `days` = selected weekdays; `interval` = every N days. */
export const TASK_REPEAT_KINDS = ['daily', 'weekdays', 'weekly', 'days', 'monthly', 'interval'] as const;
export type TaskRepeatKind = (typeof TASK_REPEAT_KINDS)[number];

export interface RepeatRule {
  kind: TaskRepeatKind;
  /** Used by `interval`. */
  intervalDays: number;
  /** ISO weekdays, 1 = Monday ... 7 = Sunday. Used by `weekly` (one day) and `days`. */
  weekdays: number[];
}

/** Fields every occurrence of a series starts with. */
export type SeriesTemplate = Pick<
  TaskDraft,
  'title' | 'description' | 'notes' | 'startTime' | 'estimatedMinutes' | 'priority' | 'category'
>;

export interface SeriesDraft extends SeriesTemplate, RepeatRule {
  startDate: DateKey;
  /** Last date an occurrence may fall on; null = no end. */
  endDate: DateKey | null;
}

export interface TaskSeries extends SeriesDraft {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export type SeriesPatch = Partial<SeriesDraft>;

export interface Attachment {
  id: string;
  taskId: string;
  fileName: string;
  /** Path relative to the app data folder (desktop) or a data URL (browser dev mode). */
  storedPath: string;
  createdAt: string;
}

export interface DailyNote {
  date: DateKey;
  note: string;
  updatedAt: string;
}

export type ThemeSetting = 'light' | 'dark' | 'system';

/** The types every install has. Users can add their own (CustomReminderType). */
export const REMINDER_TYPES = ['email', 'conversation', 'meeting', 'other'] as const;
export type BuiltInReminderType = (typeof REMINDER_TYPES)[number];
/** A built-in key such as `email`, or the id of a custom type. */
export type ReminderType = string;

export interface CustomReminderType {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

/** `none` = once; `interval` = every `repeatInterval` days; `weekdays` = Monday to Friday. */
export const REMINDER_REPEAT_KINDS = ['none', 'daily', 'weekdays', 'weekly', 'interval'] as const;
export type RepeatKind = (typeof REMINDER_REPEAT_KINDS)[number];

/** Local wall-clock date and time, `YYYY-MM-DDTHH:mm`. */
export type LocalDateTime = string;

/** `replied` and `done` are finished states; `paused` is kept but not due. */
export type ReminderStatus = 'active' | 'paused' | 'replied' | 'done';

export interface Reminder {
  id: string;
  title: string;
  type: ReminderType;
  notes: string;
  /** Next date the reminder is due. */
  nextDueDate: DateKey;
  /** `HH:mm`, optional. */
  dueTime: string | null;
  repeatKind: RepeatKind;
  repeatInterval: number;
  /** Keeps repeating until the user marks "Got a reply". */
  untilReplied: boolean;
  status: ReminderStatus;
  lastSentAt: string | null;
  /** While set and in the future, the reminder is hidden from "due" and alerts again at this time. */
  snoozedUntil: LocalDateTime | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReminderDraft {
  title: string;
  type: ReminderType;
  notes: string;
  nextDueDate: DateKey;
  dueTime: string | null;
  repeatKind: RepeatKind;
  repeatInterval: number;
  untilReplied: boolean;
}

export type ReminderPatch = Partial<ReminderDraft & Pick<Reminder, 'status' | 'lastSentAt' | 'snoozedUntil'>>;
