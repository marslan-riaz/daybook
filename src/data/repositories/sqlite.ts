import Database from '@tauri-apps/plugin-sql';
import { shiftDateKey } from '@/domain/time';
import type {
  Attachment,
  CustomReminderType,
  DailyNote,
  Reminder,
  ReminderDraft,
  ReminderPatch,
  SeriesDraft,
  SeriesPatch,
  Task,
  TaskDraft,
  AgentRun,
  CommentDraft,
  TaskComment,
  TaskOrigin,
  TaskPatch,
  TaskSeries,
} from '@/domain/types';
import { MANUAL_ORIGIN } from '@/domain/types';
import type { BackupData } from '@/domain/backup';
import type { Leave, LeaveDraft } from '@/domain/workCalendar';
import type { BridgeRequestRecord, Repositories } from './types';

const TASK_COLUMNS = `id, title, description, notes, task_date, week_start, start_time, estimated_minutes,
  actual_minutes, priority, category, status, completed_at, sort_order, timer_started_at,
  series_id, occurrence_date, source, agent_name, created_at, updated_at`;

interface TaskRow {
  id: string;
  title: string;
  description: string;
  notes: string;
  task_date: string | null;
  week_start: string;
  start_time: string | null;
  estimated_minutes: number;
  actual_minutes: number;
  priority: Task['priority'];
  category: string;
  status: Task['status'];
  completed_at: string | null;
  sort_order: number;
  timer_started_at: string | null;
  series_id: string | null;
  occurrence_date: string | null;
  source: Task['source'];
  agent_name: string | null;
  created_at: string;
  updated_at: string;
}

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  title: r.title,
  description: r.description,
  notes: r.notes,
  taskDate: r.task_date,
  weekStart: r.week_start,
  startTime: r.start_time,
  estimatedMinutes: r.estimated_minutes,
  actualMinutes: r.actual_minutes,
  priority: r.priority,
  category: r.category,
  status: r.status,
  completedAt: r.completed_at,
  sortOrder: r.sort_order,
  timerStartedAt: r.timer_started_at,
  seriesId: r.series_id,
  occurrenceDate: r.occurrence_date,
  source: r.source === 'agent' ? 'agent' : 'manual',
  agentName: r.agent_name,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Task field -> column. Only fields listed here can be written by `update`. */
const PATCH_COLUMNS: Record<keyof TaskPatch, string> = {
  title: 'title',
  description: 'description',
  notes: 'notes',
  taskDate: 'task_date',
  weekStart: 'week_start',
  startTime: 'start_time',
  estimatedMinutes: 'estimated_minutes',
  actualMinutes: 'actual_minutes',
  priority: 'priority',
  category: 'category',
  status: 'status',
  completedAt: 'completed_at',
  sortOrder: 'sort_order',
  timerStartedAt: 'timer_started_at',
  seriesId: 'series_id',
  occurrenceDate: 'occurrence_date',
};

interface SeriesRow {
  id: string;
  title: string;
  description: string;
  notes: string;
  start_time: string | null;
  estimated_minutes: number;
  priority: TaskSeries['priority'];
  category: string;
  kind: TaskSeries['kind'];
  interval_days: number;
  weekdays: string;
  start_date: string;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

const SERIES_COLUMNS = `id, title, description, notes, start_time, estimated_minutes, priority, category,
  kind, interval_days, weekdays, start_date, end_date, created_at, updated_at`;

const parseWeekdays = (value: string) =>
  value
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);

const toSeries = (r: SeriesRow): TaskSeries => ({
  id: r.id,
  title: r.title,
  description: r.description,
  notes: r.notes,
  startTime: r.start_time,
  estimatedMinutes: r.estimated_minutes,
  priority: r.priority,
  category: r.category,
  kind: r.kind,
  intervalDays: r.interval_days,
  weekdays: parseWeekdays(r.weekdays),
  startDate: r.start_date,
  endDate: r.end_date,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const SERIES_PATCH_COLUMNS: Record<keyof SeriesPatch, string> = {
  title: 'title',
  description: 'description',
  notes: 'notes',
  startTime: 'start_time',
  estimatedMinutes: 'estimated_minutes',
  priority: 'priority',
  category: 'category',
  kind: 'kind',
  intervalDays: 'interval_days',
  weekdays: 'weekdays',
  startDate: 'start_date',
  endDate: 'end_date',
};

interface AttachmentRow {
  id: string;
  task_id: string;
  file_name: string;
  stored_path: string;
  created_at: string;
}

const toAttachment = (r: AttachmentRow): Attachment => ({
  id: r.id,
  taskId: r.task_id,
  fileName: r.file_name,
  storedPath: r.stored_path,
  createdAt: r.created_at,
});

interface ReminderRow {
  id: string;
  title: string;
  type: Reminder['type'];
  notes: string;
  next_due_date: string;
  due_time: string | null;
  repeat_kind: Reminder['repeatKind'];
  repeat_interval: number;
  until_replied: number;
  status: Reminder['status'];
  last_sent_at: string | null;
  snoozed_until: string | null;
  created_at: string;
  updated_at: string;
}

const REMINDER_COLUMNS = `id, title, type, notes, next_due_date, due_time, repeat_kind, repeat_interval,
  until_replied, status, last_sent_at, snoozed_until, created_at, updated_at`;

const toReminder = (r: ReminderRow): Reminder => ({
  id: r.id,
  title: r.title,
  type: r.type,
  notes: r.notes,
  nextDueDate: r.next_due_date,
  dueTime: r.due_time,
  repeatKind: r.repeat_kind,
  repeatInterval: r.repeat_interval,
  untilReplied: Boolean(r.until_replied),
  status: r.status,
  lastSentAt: r.last_sent_at,
  snoozedUntil: r.snoozed_until,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const REMINDER_PATCH_COLUMNS: Record<keyof ReminderPatch, string> = {
  title: 'title',
  type: 'type',
  notes: 'notes',
  nextDueDate: 'next_due_date',
  dueTime: 'due_time',
  repeatKind: 'repeat_kind',
  repeatInterval: 'repeat_interval',
  untilReplied: 'until_replied',
  status: 'status',
  lastSentAt: 'last_sent_at',
  snoozedUntil: 'snoozed_until',
};

const nowIso = () => new Date().toISOString();

/** Builds `col = $1, ..., updated_at = $n` from a patch. Booleans are stored as 0/1. */
function buildSet<P extends object>(patch: P, columns: Record<keyof P, string>): { sets: string[]; params: unknown[] } {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of Object.keys(patch) as (keyof P)[]) {
    const column = columns[key];
    const value = patch[key];
    if (!column || value === undefined) continue;
    params.push(typeof value === 'boolean' ? (value ? 1 : 0) : Array.isArray(value) ? value.join(',') : value);
    sets.push(`${column} = $${params.length}`);
  }
  params.push(nowIso());
  sets.push(`updated_at = $${params.length}`);
  return { sets, params };
}

type Row = Record<string, unknown>;

interface LeaveRow {
  id: string;
  start_date: string;
  end_date: string;
  kind: Leave['kind'];
  note: string;
  created_at: string;
  updated_at: string;
}

const LEAVE_COLUMNS = 'id, start_date, end_date, kind, note, created_at, updated_at';

const toLeave = (r: LeaveRow): Leave => ({
  id: r.id,
  startDate: r.start_date,
  endDate: r.end_date,
  kind: r.kind,
  note: r.note,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const taskToRow = (t: BackupData['tasks'][number]): Row => ({
  id: t.id,
  title: t.title,
  description: t.description ?? '',
  notes: t.notes ?? '',
  task_date: t.taskDate,
  week_start: t.weekStart,
  start_time: t.startTime ?? null,
  estimated_minutes: t.estimatedMinutes,
  actual_minutes: t.actualMinutes,
  priority: t.priority,
  category: t.category ?? '',
  status: t.status,
  completed_at: t.completedAt ?? null,
  sort_order: t.sortOrder ?? 0,
  timer_started_at: t.timerStartedAt ?? null,
  series_id: t.seriesId ?? null,
  occurrence_date: t.occurrenceDate ?? null,
  source: t.source === 'agent' ? 'agent' : 'manual',
  agent_name: t.source === 'agent' ? (t.agentName ?? null) : null,
  created_at: t.createdAt,
  updated_at: t.updatedAt ?? t.createdAt,
  deleted_at: t.deletedAt ?? null,
});

const seriesToRow = (s: BackupData['series'][number]): Row => ({
  id: s.id,
  title: s.title,
  description: s.description ?? '',
  notes: s.notes ?? '',
  start_time: s.startTime ?? null,
  estimated_minutes: s.estimatedMinutes ?? 0,
  priority: s.priority ?? 'medium',
  category: s.category ?? '',
  kind: s.kind,
  interval_days: s.intervalDays ?? 1,
  weekdays: (s.weekdays ?? []).join(','),
  start_date: s.startDate,
  end_date: s.endDate ?? null,
  created_at: s.createdAt,
  updated_at: s.updatedAt ?? s.createdAt,
  deleted_at: s.deletedAt ?? null,
});

const reminderToRow = (r: BackupData['reminders'][number]): Row => ({
  id: r.id,
  title: r.title,
  type: r.type,
  notes: r.notes ?? '',
  next_due_date: r.nextDueDate,
  due_time: r.dueTime ?? null,
  repeat_kind: r.repeatKind ?? 'none',
  repeat_interval: r.repeatInterval ?? 1,
  until_replied: r.untilReplied ? 1 : 0,
  status: r.status ?? 'active',
  last_sent_at: r.lastSentAt ?? null,
  snoozed_until: r.snoozedUntil ?? null,
  created_at: r.createdAt,
  updated_at: r.updatedAt ?? r.createdAt,
  deleted_at: r.deletedAt ?? null,
});

/**
 * `dbUrl` is one workspace's database (see `DB_URLS` in src/data/index.ts); it must be one of
 * the URLs src-tauri/src/lib.rs registers migrations for.
 */
interface CommentRow {
  id: string;
  task_id: string;
  author_kind: TaskComment['authorKind'];
  author_name: string;
  body: string;
  request_id: string | null;
  run_id: string | null;
  created_at: string;
}

const COMMENT_COLUMNS = 'id, task_id, author_kind, author_name, body, request_id, run_id, created_at';

interface RunRow {
  id: string;
  task_id: string;
  kind: AgentRun['kind'];
  status: AgentRun['status'];
  started_at: string;
  finished_at: string | null;
}

const toRun = (r: RunRow): AgentRun => ({
  id: r.id,
  taskId: r.task_id,
  kind: r.kind,
  status: r.status,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
});

const toComment = (r: CommentRow): TaskComment => ({
  id: r.id,
  taskId: r.task_id,
  authorKind: r.author_kind === 'agent' ? 'agent' : 'user',
  authorName: r.author_name,
  body: r.body,
  requestId: r.request_id,
  runId: r.run_id ?? null,
  createdAt: r.created_at,
});

const commentToRow = (c: TaskComment & { deletedAt?: string | null }): Row => ({
  id: c.id,
  task_id: c.taskId,
  author_kind: c.authorKind,
  author_name: c.authorName,
  body: c.body,
  request_id: c.requestId ?? null,
  run_id: c.runId ?? null,
  created_at: c.createdAt,
  deleted_at: c.deletedAt ?? null,
});

export async function createSqliteRepositories(dbUrl: string): Promise<Repositories> {
  // Opening the database runs any pending migrations.
  const db = await Database.load(dbUrl);

  const selectTasks = async (where: string, params: unknown[]): Promise<Task[]> => {
    const rows = await db.select<TaskRow[]>(
      `SELECT ${TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND ${where} ORDER BY sort_order, created_at`,
      params,
    );
    return rows.map(toTask);
  };

  const getTask = async (id: string): Promise<Task> => {
    const [task] = await selectTasks('id = $1', [id]);
    if (!task) throw new Error('This task no longer exists.');
    return task;
  };

  /** Inserts a new pending task. With `ifAbsent`, an existing row with this id (even deleted) wins. Returns rows inserted. */
  const insertTask = async (
    id: string,
    draft: TaskDraft,
    sortOrder: number,
    ifAbsent: boolean,
    origin: TaskOrigin = MANUAL_ORIGIN,
  ): Promise<number> => {
    const now = nowIso();
    const result = await db.execute(
      `INSERT ${ifAbsent ? 'OR IGNORE ' : ''}INTO tasks (id, title, description, notes, task_date, week_start, start_time,
         estimated_minutes, actual_minutes, priority, category, status, sort_order, source, agent_name, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12, $13, $14, $15, $16)`,
      [
        id,
        draft.title,
        draft.description,
        draft.notes,
        draft.taskDate,
        draft.weekStart,
        draft.startTime,
        draft.estimatedMinutes,
        draft.actualMinutes,
        draft.priority,
        draft.category,
        sortOrder,
        origin.source,
        origin.agentName,
        now,
        now,
      ],
    );
    return result.rowsAffected;
  };

  const selectBridge = async (where: string, params: unknown[]): Promise<BridgeRequestRecord | null> => {
    const rows = await db.select<{ request_id: string; kind: 'create_task'; payload: string; task_id: string; created_at: string }[]>(
      `SELECT request_id, kind, payload, task_id, created_at FROM bridge_requests WHERE ${where} LIMIT 1`,
      params,
    );
    const r = rows[0];
    return r ? { requestId: r.request_id, kind: r.kind, payload: r.payload, taskId: r.task_id, createdAt: r.created_at } : null;
  };

  const getReminder = async (id: string): Promise<Reminder> => {
    const rows = await db.select<ReminderRow[]>(
      `SELECT ${REMINDER_COLUMNS} FROM reminders WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    if (!rows[0]) throw new Error('This reminder no longer exists.');
    return toReminder(rows[0]);
  };

  const getReminderType = async (id: string): Promise<CustomReminderType> => {
    const rows = await db.select<{ id: string; name: string; created_at: string; updated_at: string }[]>(
      'SELECT id, name, created_at, updated_at FROM reminder_types WHERE id = $1 AND deleted_at IS NULL',
      [id],
    );
    if (!rows[0]) throw new Error('This reminder type no longer exists.');
    return { id: rows[0].id, name: rows[0].name, createdAt: rows[0].created_at, updatedAt: rows[0].updated_at };
  };

  const getLeave = async (id: string): Promise<Leave> => {
    const rows = await db.select<LeaveRow[]>(`SELECT ${LEAVE_COLUMNS} FROM leaves WHERE id = $1 AND deleted_at IS NULL`, [id]);
    if (!rows[0]) throw new Error('This leave no longer exists.');
    return toLeave(rows[0]);
  };

  const getSeries = async (id: string): Promise<TaskSeries | null> => {
    const rows = await db.select<SeriesRow[]>(
      `SELECT ${SERIES_COLUMNS} FROM task_series WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    return rows[0] ? toSeries(rows[0]) : null;
  };

  /** Inserts one row; column names come from our own mappers, never from the file. */
  /** Inserts a row, or overwrites every column of the row with the same key. */
  const upsert = async (table: string, row: Row, key = 'id') => {
    const columns = Object.keys(row);
    const placeholders = columns.map((_, i) => `$${i + 1}`);
    const updates = columns.filter((c) => c !== key).map((c) => `${c} = excluded.${c}`);
    await db.execute(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})
       ON CONFLICT(${key}) DO UPDATE SET ${updates.join(', ')}`,
      Object.values(row),
    );
  };

  const insert = async (table: string, row: Row) => {
    const columns = Object.keys(row);
    const placeholders = columns.map((_, i) => `$${i + 1}`);
    await db.execute(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`, Object.values(row));
  };

  return {
    tasks: {
      listByDate: (date) => selectTasks('task_date = $1', [date]),
      listInRange: (from, to) => selectTasks('task_date >= $1 AND task_date <= $2', [from, to]),
      listOverdue: (before) => selectTasks("task_date < $1 AND status = 'pending'", [before]),
      listRunningTimers: () => selectTasks('timer_started_at IS NOT NULL', []),
      // A stored week start anywhere in [weekStart, weekStart + 6] belongs to this week, so
      // tasks filed under a Monday week still show after switching to Sunday weeks (and back).
      listUnscheduled: (weekStart, includeEarlierPending) =>
        includeEarlierPending
          ? selectTasks(
              `task_date IS NULL AND ((week_start >= $1 AND week_start <= $2)
                OR (status = 'pending' AND (week_start < $3 OR week_start IS NULL)))`,
              [weekStart, shiftDateKey(weekStart, 6), weekStart],
            )
          : selectTasks('task_date IS NULL AND week_start >= $1 AND week_start <= $2', [weekStart, shiftDateKey(weekStart, 6)]),
      listPending: () => selectTasks("status = 'pending'", []),
      async listCompleted(fromIso, toIso) {
        const rows = await db.select<TaskRow[]>(
          `SELECT ${TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND status = 'completed'
             AND completed_at >= $1 AND completed_at < $2 ORDER BY completed_at DESC`,
          [fromIso, toIso],
        );
        return rows.map(toTask);
      },
      async search(text, limit) {
        // LIKE is case-insensitive for ASCII in SQLite; %, _ and \ in the text are escaped.
        const pattern = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const rows = await db.select<TaskRow[]>(
          `SELECT ${TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND (
             title LIKE $1 ESCAPE '\\' OR description LIKE $2 ESCAPE '\\'
             OR notes LIKE $3 ESCAPE '\\' OR category LIKE $4 ESCAPE '\\')
           ORDER BY COALESCE(task_date, week_start) DESC, created_at DESC LIMIT $5`,
          [pattern, pattern, pattern, pattern, limit],
        );
        return rows.map(toTask);
      },
      async discardGenerated(id) {
        const result = await db.execute(
          `DELETE FROM tasks WHERE id = $1 AND series_id IS NOT NULL AND status = 'pending'
             AND actual_minutes = 0 AND timer_started_at IS NULL AND updated_at = created_at
             AND NOT EXISTS (SELECT 1 FROM task_attachments WHERE task_id = $2)`,
          [id, id],
        );
        return result.rowsAffected > 0;
      },
      listSeriesOccurrences: (seriesId, fromDate) =>
        selectTasks('series_id = $1 AND occurrence_date >= $2', [seriesId, fromDate]),

      async get(id: string) {
        const [task] = await selectTasks('id = $1', [id]);
        return task ?? null;
      },

      async createOccurrence(draft: TaskDraft, seriesId: string, occurrenceDate: string) {
        const id = crypto.randomUUID();
        const now = nowIso();
        // The unique index on (series_id, occurrence_date) turns a repeat into a no-op.
        const result = await db.execute(
          `INSERT OR IGNORE INTO tasks (id, title, description, notes, task_date, week_start, start_time,
             estimated_minutes, actual_minutes, priority, category, status, sort_order, series_id, occurrence_date,
             created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12, $13, $14, $15, $16)`,
          [
            id,
            draft.title,
            draft.description,
            draft.notes,
            draft.taskDate,
            draft.weekStart,
            draft.startTime,
            draft.estimatedMinutes,
            draft.actualMinutes,
            draft.priority,
            draft.category,
            Date.now(),
            seriesId,
            occurrenceDate,
            now,
            now,
          ],
        );
        return result.rowsAffected > 0 ? getTask(id) : null;
      },

      async create(draft: TaskDraft, sortOrder?: number) {
        const id = crypto.randomUUID();
        await insertTask(id, draft, sortOrder ?? Date.now(), false);
        return getTask(id);
      },

      async createWithId(id: string, draft: TaskDraft, origin: TaskOrigin) {
        return (await insertTask(id, draft, Date.now(), true, origin)) > 0;
      },

      async restoreCopy(task: Task) {
        await upsert('tasks', { ...taskToRow({ ...task, deletedAt: null }), updated_at: nowIso() });
      },

      async update(id: string, patch: TaskPatch) {
        const { sets, params } = buildSet(patch, PATCH_COLUMNS);
        params.push(id);
        await db.execute(
          `UPDATE tasks SET ${sets.join(', ')} WHERE id = $${params.length} AND deleted_at IS NULL`,
          params,
        );
        return getTask(id);
      },

      async remove(id: string) {
        const now = nowIso();
        await db.execute('UPDATE tasks SET deleted_at = $1, updated_at = $2 WHERE id = $3', [now, now, id]);
      },
    },

    attachments: {
      async listForTask(taskId) {
        const rows = await db.select<AttachmentRow[]>(
          `SELECT id, task_id, file_name, stored_path, created_at FROM task_attachments
           WHERE task_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
          [taskId],
        );
        return rows.map(toAttachment);
      },
      async add(taskId, fileName, storedPath) {
        const attachment: Attachment = {
          id: crypto.randomUUID(),
          taskId,
          fileName,
          storedPath,
          createdAt: nowIso(),
        };
        await db.execute(
          'INSERT INTO task_attachments (id, task_id, file_name, stored_path, created_at) VALUES ($1, $2, $3, $4, $5)',
          [attachment.id, taskId, fileName, storedPath, attachment.createdAt],
        );
        return attachment;
      },
      async remove(id) {
        await db.execute('UPDATE task_attachments SET deleted_at = $1 WHERE id = $2', [nowIso(), id]);
      },
      async restoreCopy(a) {
        await upsert('task_attachments', {
          id: a.id,
          task_id: a.taskId,
          file_name: a.fileName,
          stored_path: a.storedPath,
          created_at: a.createdAt,
          deleted_at: null,
        });
      },
    },

    comments: {
      async listForTask(taskId) {
        const rows = await db.select<CommentRow[]>(
          `SELECT ${COMMENT_COLUMNS} FROM task_comments WHERE task_id = $1 AND deleted_at IS NULL ORDER BY created_at, rowid`,
          [taskId],
        );
        return rows.map(toComment);
      },
      async add(draft: CommentDraft, requestId?: string) {
        const id = crypto.randomUUID();
        // The unique request_id makes a replayed bridge request a no-op; the earlier comment is returned.
        await db.execute(
          `INSERT OR IGNORE INTO task_comments (id, task_id, author_kind, author_name, body, request_id, run_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, draft.taskId, draft.authorKind, draft.authorName, draft.body, requestId ?? null, draft.runId ?? null, nowIso()],
        );
        const rows = await db.select<CommentRow[]>(
          requestId
            ? `SELECT ${COMMENT_COLUMNS} FROM task_comments WHERE request_id = $1`
            : `SELECT ${COMMENT_COLUMNS} FROM task_comments WHERE id = $1`,
          [requestId ?? id],
        );
        if (!rows[0]) throw new Error('Could not save the comment.');
        return toComment(rows[0]);
      },
      async getByRequest(requestId) {
        const rows = await db.select<CommentRow[]>(`SELECT ${COMMENT_COLUMNS} FROM task_comments WHERE request_id = $1`, [requestId]);
        return rows[0] ? toComment(rows[0]) : null;
      },
      async remove(id) {
        await db.execute('UPDATE task_comments SET deleted_at = $1 WHERE id = $2', [nowIso(), id]);
      },
      async restoreCopy(comment) {
        await upsert('task_comments', commentToRow({ ...comment, deletedAt: null }));
      },
    },

    runs: {
      async start(taskId, kind, staleBefore) {
        const now = nowIso();
        await db.execute(
          `UPDATE agent_runs SET status = 'interrupted', finished_at = $1
           WHERE task_id = $2 AND status = 'running' AND started_at < $3`,
          [now, taskId, staleBefore],
        );
        const id = crypto.randomUUID();
        // The partial unique index allows one running run per task; a second start inserts nothing.
        const result = await db.execute(
          `INSERT OR IGNORE INTO agent_runs (id, task_id, kind, status, started_at) VALUES ($1, $2, $3, 'running', $4)`,
          [id, taskId, kind, now],
        );
        if (result.rowsAffected === 0) return null;
        return { id, taskId, kind, status: 'running', startedAt: now, finishedAt: null };
      },
      async finish(id, status) {
        await db.execute(`UPDATE agent_runs SET status = $1, finished_at = $2 WHERE id = $3 AND status = 'running'`, [status, nowIso(), id]);
      },
      async listForTask(taskId) {
        const rows = await db.select<RunRow[]>(
          'SELECT id, task_id, kind, status, started_at, finished_at FROM agent_runs WHERE task_id = $1 ORDER BY started_at DESC, rowid DESC',
          [taskId],
        );
        return rows.map(toRun);
      },
    },

    notes: {
      async get(date) {
        const rows = await db.select<{ note_date: string; note: string; updated_at: string }[]>(
          'SELECT note_date, note, updated_at FROM daily_notes WHERE note_date = $1',
          [date],
        );
        return rows[0] ? { date: rows[0].note_date, note: rows[0].note, updatedAt: rows[0].updated_at } : null;
      },
      async save(date, note): Promise<DailyNote> {
        const updatedAt = nowIso();
        await db.execute(
          `INSERT INTO daily_notes (note_date, note, updated_at) VALUES ($1, $2, $3)
           ON CONFLICT (note_date) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at`,
          [date, note, updatedAt],
        );
        return { date, note, updatedAt };
      },
    },

    reminders: {
      async list() {
        const rows = await db.select<ReminderRow[]>(
          `SELECT ${REMINDER_COLUMNS} FROM reminders WHERE deleted_at IS NULL ORDER BY next_due_date, created_at`,
          [],
        );
        return rows.map(toReminder);
      },
      async create(draft: ReminderDraft) {
        const id = crypto.randomUUID();
        const now = nowIso();
        await db.execute(
          `INSERT INTO reminders (id, title, type, notes, next_due_date, due_time, repeat_kind, repeat_interval,
             until_replied, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10, $11)`,
          [
            id,
            draft.title,
            draft.type,
            draft.notes,
            draft.nextDueDate,
            draft.dueTime,
            draft.repeatKind,
            draft.repeatInterval,
            draft.untilReplied ? 1 : 0,
            now,
            now,
          ],
        );
        return getReminder(id);
      },
      async update(id: string, patch: ReminderPatch) {
        const { sets, params } = buildSet(patch, REMINDER_PATCH_COLUMNS);
        params.push(id);
        await db.execute(
          `UPDATE reminders SET ${sets.join(', ')} WHERE id = $${params.length} AND deleted_at IS NULL`,
          params,
        );
        return getReminder(id);
      },
      async remove(id: string) {
        const now = nowIso();
        await db.execute('UPDATE reminders SET deleted_at = $1, updated_at = $2 WHERE id = $3', [now, now, id]);
      },
    },

    reminderTypes: {
      async list() {
        const rows = await db.select<{ id: string; name: string; created_at: string; updated_at: string }[]>(
          'SELECT id, name, created_at, updated_at FROM reminder_types WHERE deleted_at IS NULL ORDER BY name',
          [],
        );
        return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at }));
      },
      async create(name: string) {
        const id = crypto.randomUUID();
        const now = nowIso();
        await db.execute('INSERT INTO reminder_types (id, name, created_at, updated_at) VALUES ($1, $2, $3, $4)', [
          id,
          name,
          now,
          now,
        ]);
        return getReminderType(id);
      },
      async rename(id: string, name: string) {
        await db.execute('UPDATE reminder_types SET name = $1, updated_at = $2 WHERE id = $3 AND deleted_at IS NULL', [
          name,
          nowIso(),
          id,
        ]);
        return getReminderType(id);
      },
      async remove(id: string) {
        const now = nowIso();
        await db.execute('UPDATE reminder_types SET deleted_at = $1, updated_at = $2 WHERE id = $3', [now, now, id]);
      },
    },

    series: {
      async list() {
        const rows = await db.select<SeriesRow[]>(
          `SELECT ${SERIES_COLUMNS} FROM task_series WHERE deleted_at IS NULL ORDER BY created_at`,
          [],
        );
        return rows.map(toSeries);
      },
      get: getSeries,
      async create(draft: SeriesDraft) {
        const id = crypto.randomUUID();
        const now = nowIso();
        await db.execute(
          `INSERT INTO task_series (id, title, description, notes, start_time, estimated_minutes, priority, category,
             kind, interval_days, weekdays, start_date, end_date, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            id,
            draft.title,
            draft.description,
            draft.notes,
            draft.startTime,
            draft.estimatedMinutes,
            draft.priority,
            draft.category,
            draft.kind,
            draft.intervalDays,
            draft.weekdays.join(','),
            draft.startDate,
            draft.endDate,
            now,
            now,
          ],
        );
        const created = await getSeries(id);
        if (!created) throw new Error('The repeating task could not be saved.');
        return created;
      },
      async update(id: string, patch: SeriesPatch) {
        const { sets, params } = buildSet(patch, SERIES_PATCH_COLUMNS);
        params.push(id);
        await db.execute(
          `UPDATE task_series SET ${sets.join(', ')} WHERE id = $${params.length} AND deleted_at IS NULL`,
          params,
        );
        const updated = await getSeries(id);
        if (!updated) throw new Error('This repeating task no longer exists.');
        return updated;
      },
      async remove(id: string) {
        const now = nowIso();
        await db.execute('UPDATE task_series SET deleted_at = $1, updated_at = $2 WHERE id = $3', [now, now, id]);
      },
    },

    leaves: {
      async list() {
        const rows = await db.select<LeaveRow[]>(
          `SELECT ${LEAVE_COLUMNS} FROM leaves WHERE deleted_at IS NULL ORDER BY start_date`,
          [],
        );
        return rows.map(toLeave);
      },
      async create(draft: LeaveDraft) {
        const id = crypto.randomUUID();
        const now = nowIso();
        await db.execute(
          'INSERT INTO leaves (id, start_date, end_date, kind, note, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [id, draft.startDate, draft.endDate, draft.kind, draft.note, now, now],
        );
        return getLeave(id);
      },
      async update(id: string, draft: LeaveDraft) {
        await db.execute(
          `UPDATE leaves SET start_date = $1, end_date = $2, kind = $3, note = $4, updated_at = $5
           WHERE id = $6 AND deleted_at IS NULL`,
          [draft.startDate, draft.endDate, draft.kind, draft.note, nowIso(), id],
        );
        return getLeave(id);
      },
      async remove(id: string) {
        const now = nowIso();
        await db.execute('UPDATE leaves SET deleted_at = $1, updated_at = $2 WHERE id = $3', [now, now, id]);
      },
    },

    backup: {
      async exportAll(): Promise<BackupData> {
        type WithDeleted<R> = R & { deleted_at: string | null };
        const [tasks, attachments, notes, reminders, reminderTypes, series, settings, leaves, comments] = await Promise.all([
          db.select<WithDeleted<TaskRow>[]>(`SELECT ${TASK_COLUMNS}, deleted_at FROM tasks`, []),
          db.select<WithDeleted<AttachmentRow>[]>(
            'SELECT id, task_id, file_name, stored_path, created_at, deleted_at FROM task_attachments',
            [],
          ),
          db.select<{ note_date: string; note: string; updated_at: string }[]>('SELECT note_date, note, updated_at FROM daily_notes', []),
          db.select<WithDeleted<ReminderRow>[]>(`SELECT ${REMINDER_COLUMNS}, deleted_at FROM reminders`, []),
          db.select<{ id: string; name: string; created_at: string; updated_at: string; deleted_at: string | null }[]>(
            'SELECT id, name, created_at, updated_at, deleted_at FROM reminder_types',
            [],
          ),
          db.select<WithDeleted<SeriesRow>[]>(`SELECT ${SERIES_COLUMNS}, deleted_at FROM task_series`, []),
          db.select<{ key: string; value: string }[]>('SELECT key, value FROM settings', []),
          db.select<WithDeleted<LeaveRow>[]>(`SELECT ${LEAVE_COLUMNS}, deleted_at FROM leaves`, []),
          db.select<WithDeleted<CommentRow>[]>(`SELECT ${COMMENT_COLUMNS}, deleted_at FROM task_comments`, []),
        ]);
        return {
          tasks: tasks.map((r) => ({ ...toTask(r), deletedAt: r.deleted_at })),
          attachments: attachments.map((r) => ({ ...toAttachment(r), deletedAt: r.deleted_at })),
          notes: notes.map((r) => ({ date: r.note_date, note: r.note, updatedAt: r.updated_at })),
          reminders: reminders.map((r) => ({ ...toReminder(r), deletedAt: r.deleted_at })),
          reminderTypes: reminderTypes.map((r) => ({
            id: r.id,
            name: r.name,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
            deletedAt: r.deleted_at,
          })),
          series: series.map((r) => ({ ...toSeries(r), deletedAt: r.deleted_at })),
          leaves: leaves.map((r) => ({ ...toLeave(r), deletedAt: r.deleted_at })),
          comments: comments.map((r) => ({ ...toComment(r), deletedAt: r.deleted_at })),
          settings: Object.fromEntries(settings.map((r) => [r.key, r.value])),
        };
      },

      async replaceAll(data: BackupData) {
        // Children before parents (foreign keys are enforced).
        for (const table of ['agent_runs', 'task_comments', 'task_attachments', 'tasks', 'task_series', 'reminders', 'reminder_types', 'daily_notes', 'leaves', 'settings']) {
          await db.execute(`DELETE FROM ${table}`, []);
        }
        const now = nowIso();
        for (const s of data.series) await insert('task_series', seriesToRow(s));
        for (const t of data.tasks) await insert('tasks', taskToRow(t));
        for (const a of data.attachments) {
          await insert('task_attachments', {
            id: a.id,
            task_id: a.taskId,
            file_name: a.fileName ?? '',
            stored_path: a.storedPath,
            created_at: a.createdAt ?? now,
            deleted_at: a.deletedAt ?? null,
          });
        }
        for (const t of data.reminderTypes) {
          await insert('reminder_types', {
            id: t.id,
            name: t.name,
            created_at: t.createdAt ?? now,
            updated_at: t.updatedAt ?? now,
            deleted_at: t.deletedAt ?? null,
          });
        }
        for (const r of data.reminders) await insert('reminders', reminderToRow(r));
        for (const n of data.notes) await insert('daily_notes', { note_date: n.date, note: n.note, updated_at: n.updatedAt ?? now });
        for (const l of data.leaves ?? []) {
          await insert('leaves', {
            id: l.id,
            start_date: l.startDate,
            end_date: l.endDate,
            kind: l.kind ?? 'annual',
            note: l.note ?? '',
            created_at: l.createdAt ?? now,
            updated_at: l.updatedAt ?? now,
            deleted_at: l.deletedAt ?? null,
          });
        }
        for (const [key, value] of Object.entries(data.settings)) {
          await insert('settings', { key, value, updated_at: now });
        }
        // After the tasks (foreign key). Comments on tasks missing from the backup are skipped.
        const taskIds = new Set(data.tasks.map((t) => t.id));
        for (const c of data.comments ?? []) {
          if (taskIds.has(c.taskId)) await insert('task_comments', commentToRow(c));
        }
      },
    },

    bridge: {
      async claim(record) {
        // The primary key makes a replayed request id a no-op; the earlier record is returned.
        await db.execute(
          `INSERT OR IGNORE INTO bridge_requests (request_id, kind, payload, task_id, created_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [record.requestId, record.kind, record.payload, record.taskId, nowIso()],
        );
        const stored = await selectBridge('request_id = $1', [record.requestId]);
        if (!stored) throw new Error('Could not record the bridge request.');
        return stored;
      },
      get: (requestId) => selectBridge('request_id = $1', [requestId]),
      findByTask: (taskId) => selectBridge('task_id = $1', [taskId]),
    },

    settings: {
      async getAll() {
        const rows = await db.select<{ key: string; value: string }[]>('SELECT key, value FROM settings', []);
        return Object.fromEntries(rows.map((r) => [r.key, r.value]));
      },
      async set(key, value) {
        await db.execute(
          `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [key, value, nowIso()],
        );
      },
    },
  };
}
