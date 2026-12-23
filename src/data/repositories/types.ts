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
  AgentRun,
  AgentRunStatus,
  CommentDraft,
  TaskComment,
  TaskOrigin,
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
   * Creates a task with a caller-chosen id, unless a row with that id already exists (even a
   * deleted one). Returns true when it was created. Lets the task bridge finish a create that
   * was interrupted without ever making a second row.
   */
  createWithId(id: string, draft: TaskDraft, origin: TaskOrigin): Promise<boolean>;
  /**
   * Writes this exact task (same id and every field) as a live task, replacing any row with
   * that id, including a deleted one. Used to move a task in from another workspace.
   */
  restoreCopy(task: Task): Promise<void>;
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
  /**
   * `basedOn` is the task as the user saw it when editing. Storage shared between devices uses
   * it to keep another device's change to other fields and refuse a clash on the same one
   * (`ChangedElsewhereError`); storage with one user on one device ignores it.
   */
  update(id: string, patch: TaskPatch, basedOn?: Task): Promise<Task>;
  /** Soft delete. */
  remove(id: string): Promise<void>;
}

export interface AttachmentRepository {
  listForTask(taskId: string): Promise<Attachment[]>;
  add(taskId: string, fileName: string, storedPath: string): Promise<Attachment>;
  /** Writes this exact attachment record as live (moving a task in from another workspace). The file stays where it is. */
  restoreCopy(attachment: Attachment): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface CommentRepository {
  /** Live comments on a task, oldest first. */
  listForTask(taskId: string): Promise<TaskComment[]>;
  /**
   * Adds a comment. With `requestId` (a bridge request), a comment already posted by that
   * request is returned instead of adding a second one.
   */
  add(draft: CommentDraft, requestId?: string): Promise<TaskComment>;
  /** The comment a bridge request posted, deleted or not, or null. */
  getByRequest(requestId: string): Promise<TaskComment | null>;
  /** Soft delete. */
  remove(id: string): Promise<void>;
  /** Writes this exact comment as live (moving a task in from another workspace). */
  restoreCopy(comment: TaskComment): Promise<void>;
}

export interface AgentRunRepository {
  /**
   * Starts a run unless one is already running on the task; returns null then. A running
   * run that started before `staleBefore` (ISO) is first marked interrupted, so a run the
   * app never finished (it quit) does not block the task forever.
   */
  start(taskId: string, kind: AgentRun['kind'], staleBefore: string): Promise<AgentRun | null>;
  finish(id: string, status: Exclude<AgentRunStatus, 'running'>): Promise<void>;
  /** Newest first. */
  listForTask(taskId: string): Promise<AgentRun[]>;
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

/** A create request received through the local task bridge (see src/stores/bridge.ts). */
export interface BridgeRequestRecord {
  requestId: string;
  kind: 'create_task';
  /** Canonical JSON of the normalized parameters. */
  payload: string;
  taskId: string;
  createdAt: string;
}

export interface BridgeRepository {
  /**
   * Records a create request and the id of the task it will create, unless the request id is
   * already recorded. Returns the stored record: the new one, or the earlier one on a replay.
   */
  claim(record: Omit<BridgeRequestRecord, 'createdAt'>): Promise<BridgeRequestRecord>;
  get(requestId: string): Promise<BridgeRequestRecord | null>;
  /** The create request that made this task, or null if the bridge did not create it. */
  findByTask(taskId: string): Promise<BridgeRequestRecord | null>;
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
  comments: CommentRepository;
  runs: AgentRunRepository;
  notes: NoteRepository;
  reminders: ReminderRepository;
  reminderTypes: ReminderTypeRepository;
  series: SeriesRepository;
  leaves: LeaveRepository;
  backup: BackupRepository;
  settings: SettingsRepository;
  bridge: BridgeRepository;
}
