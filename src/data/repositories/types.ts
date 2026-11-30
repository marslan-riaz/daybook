import type {
  Attachment,
  CustomReminderType,
  DailyNote,
  DateKey,
  Reminder,
  ReminderDraft,
  ReminderPatch,
  SeriesDraft,
  SeriesPatch,
  Task,
  TaskDraft,
  TaskPatch,
  TaskSeries,
} from '@/domain/types';
import type { BackupData } from '@/domain/backup';
import type { Leave, LeaveDraft } from '@/domain/workCalendar';

/**
 * Storage contracts. The UI and stores depend only on these interfaces, so a
 * backend can be swapped (SQLite today; a web or cloud-synced backend later)
 * without touching business logic or components.
 */
export interface TaskRepository {
  /** A live task, or null when it does not exist or was deleted. */
  get(id: string): Promise<Task | null>;
  listByDate(date: DateKey): Promise<Task[]>;
  /** Inclusive range. */
  listInRange(from: DateKey, to: DateKey): Promise<Task[]>;
  /** Pending tasks dated before `before`. */
  listOverdue(before: DateKey): Promise<Task[]>;
  listRunningTimers(): Promise<Task[]>;
  /**
   * Tasks without a date in the week starting `weekStart` (a stored week start anywhere in
   * that week counts, so changing the first day of the week loses nothing). With `includeEarlierPending`,
   * also pending unscheduled tasks from earlier weeks (they carry forward).
   */
  listUnscheduled(weekStart: DateKey, includeEarlierPending: boolean): Promise<Task[]>;
  /** Every pending task, dated or not. */
  listPending(): Promise<Task[]>;
  /** Completed tasks whose completedAt (ISO UTC) is in [fromIso, toIso), newest first. */
  listCompleted(fromIso: string, toIso: string): Promise<Task[]>;
  /**
   * Tasks whose title, description, notes or category contain `text` (case-insensitive),
   * newest first, at most `limit`.
   */
  search(text: string, limit: number): Promise<Task[]>;
  /** `sortOrder` defaults to the current time, which puts the task last. */
  create(draft: TaskDraft, sortOrder?: number): Promise<Task>;
  /**
   * Creates the occurrence of a series for `occurrenceDate`, unless one already exists
   * (even a deleted one). Returns the new task, or null when it already existed.
   */
  createOccurrence(draft: TaskDraft, seriesId: string, occurrenceDate: DateKey): Promise<Task | null>;
  /**
   * Removes an occurrence that was generated and never touched (pending, no time logged,
   * no timer, no attachments, never edited), so its slot can be generated again when the
   * working days or leave change. The one hard delete in the app: such a row holds no user
   * data. Returns false, changing nothing, if the task was touched.
   */
  discardGenerated(id: string): Promise<boolean>;
  /** Live occurrences of a series whose occurrence date is on or after `fromDate`. */
  listSeriesOccurrences(seriesId: string, fromDate: DateKey): Promise<Task[]>;
  update(id: string, patch: TaskPatch): Promise<Task>;
  /** Soft delete. */
  remove(id: string): Promise<void>;
}

export interface AttachmentRepository {
  listForTask(taskId: string): Promise<Attachment[]>;
  add(taskId: string, fileName: string, storedPath: string): Promise<Attachment>;
  remove(id: string): Promise<void>;
}

export interface NoteRepository {
  get(date: DateKey): Promise<DailyNote | null>;
  save(date: DateKey, note: string): Promise<DailyNote>;
}

export interface ReminderRepository {
  /** All reminders that are not deleted, in any status. */
  list(): Promise<Reminder[]>;
  create(draft: ReminderDraft): Promise<Reminder>;
  update(id: string, patch: ReminderPatch): Promise<Reminder>;
  /** Soft delete. */
  remove(id: string): Promise<void>;
}

export interface ReminderTypeRepository {
  /** Custom types that are not deleted. */
  list(): Promise<CustomReminderType[]>;
  create(name: string): Promise<CustomReminderType>;
  rename(id: string, name: string): Promise<CustomReminderType>;
  /** Soft delete. Move reminders off the type first. */
  remove(id: string): Promise<void>;
}

export interface SeriesRepository {
  /** Series that are not deleted. */
  list(): Promise<TaskSeries[]>;
  get(id: string): Promise<TaskSeries | null>;
  create(draft: SeriesDraft): Promise<TaskSeries>;
  update(id: string, patch: SeriesPatch): Promise<TaskSeries>;
  /** Soft delete. Existing occurrences stay. */
  remove(id: string): Promise<void>;
}

export interface SettingsRepository {
  getAll(): Promise<Record<string, string>>;
  set(key: string, value: string): Promise<void>;
}

export interface LeaveRepository {
  /** Leaves that are not deleted. */
  list(): Promise<Leave[]>;
  create(draft: LeaveDraft): Promise<Leave>;
  update(id: string, draft: LeaveDraft): Promise<Leave>;
  /** Soft delete. */
  remove(id: string): Promise<void>;
}

export interface BackupRepository {
  /** Every record, deleted ones included. */
  exportAll(): Promise<BackupData>;
  /** Replaces all data with `data`. Destructive: callers keep a safety copy first. */
  replaceAll(data: BackupData): Promise<void>;
}

export interface Repositories {
  tasks: TaskRepository;
  attachments: AttachmentRepository;
  notes: NoteRepository;
  reminders: ReminderRepository;
  reminderTypes: ReminderTypeRepository;
  series: SeriesRepository;
  leaves: LeaveRepository;
  backup: BackupRepository;
  settings: SettingsRepository;
}
