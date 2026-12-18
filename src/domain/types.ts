/** Core domain types. Nothing in this folder may import from UI, data or platform code. */

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export type TaskStatus = 'pending' | 'completed';

/** Who created a task: someone in the app, or an agent through the task bridge. */
export type TaskSource = 'manual' | 'agent';

/** Set once when a task is created; never edited. */
export interface TaskOrigin {
  source: TaskSource;
  /** The agent's name ("Claude", "ChatGPT", ...) for `agent`; null for `manual`. */
  agentName: string | null;
}

export const MANUAL_ORIGIN: TaskOrigin = { source: 'manual', agentName: null };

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
  /** Manual or agent; copies, duplicates and repeating occurrences are manual. */
  source: TaskSource;
  agentName: string | null;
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

/** A comment on a task, by an agent (through the task bridge) or by the user in the app. */
export interface TaskComment {
  id: string;
  taskId: string;
  authorKind: 'agent' | 'user';
  /** The agent's name, or the user's display name ("You" when none is set). */
  authorName: string;
  body: string;
  /** The bridge request that posted it; null for comments written in the app. */
  requestId: string | null;
  /** The agent run that posted it (a simulated step); null otherwise. */
  runId: string | null;
  createdAt: string;
}

export type CommentDraft = Pick<TaskComment, 'taskId' | 'authorKind' | 'authorName' | 'body'> & { runId?: string | null };

/** How an agent run ended, or `running`. `interrupted`: the app stopped mid-run. */
export type AgentRunStatus = 'running' | 'ready_for_review' | 'needs_input' | 'interrupted';

/** One run of agents on a task: a simulated dry run, or one manual Claude run. */
export interface AgentRun {
  id: string;
  taskId: string;
  /** `dry_run`: simulated stub agents. `claude_once`: one real Claude run. `build_and_test`: Claude builds, Codex tests. */
  kind: 'dry_run' | 'claude_once' | 'build_and_test';
  status: AgentRunStatus;
  startedAt: string;
  finishedAt: string | null;
}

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
