import type { SupabaseClient } from '@supabase/supabase-js';
import type { BackupData } from '@/domain/backup';
import { ChangedElsewhereError } from '@/domain/merge';
import { shiftDateKey } from '@/domain/time';
import {
  MANUAL_ORIGIN,
  type AgentRun,
  type Attachment,
  type CustomReminderType,
  type Reminder,
  type ReminderPatch,
  type SeriesPatch,
  type Task,
  type TaskComment,
  type TaskDraft,
  type TaskOrigin,
  type TaskPatch,
  type TaskSeries,
} from '@/domain/types';
import type { Leave, LeaveDraft } from '@/domain/workCalendar';
import { SHARED_SETTING_KEYS, type WorkspaceId } from '@/domain/workspaces';
import type { BridgeRequestRecord, Repositories, SettingsRepository } from './types';

/**
 * The hosted app's storage: one workspace of the Supabase project (tables in
 * supabase/migrations/*_workspaces.sql). Postgres decides who may read or write each workspace;
 * nothing here falls back to the browser's storage.
 *
 * Several devices share the data, so an edit is checked against the row this device last read
 * (`revision`). Changes to other fields are kept; a clash on the same field is refused with
 * `ChangedElsewhereError`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
interface Reply {
  data: any;
  error: { message: string; code?: string } | null;
  status: number;
}

/** Supabase returns at most this many rows per request, so lists are read in pages. */
const PAGE = 1000;
const IMAGE_MAX = 7_000_000;

export async function run(request: PromiseLike<Reply>): Promise<any> {
  const { data, error, status } = await request;
  if (!error) return data;
  if (!status) throw new Error('Couldn’t reach Nudge. Check your connection and try again.');
  if (status === 401) throw new Error('Your sign-in has expired. Sign out and sign in again.');
  if (error.code === '42501') throw new Error('You do not have access to this space.');
  throw new Error(error.message);
}

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());
const isoAt = (value: string): string => new Date(value).toISOString();
const nowIso = () => new Date().toISOString();

const TIMESTAMPS = new Set(['completed_at', 'timer_started_at', 'last_sent_at']);
const same = (column: string, a: unknown, b: unknown) =>
  a === b || (TIMESTAMPS.has(column) && a != null && b != null && Date.parse(String(a)) === Date.parse(String(b)));

/** `taskDate` -> `task_date`. Every patchable field maps to its column this way. */
const column = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

function toRow(patch: object): Row {
  const row: Row = {};
  for (const [field, value] of Object.entries(patch)) {
    if (value !== undefined) row[column(field)] = Array.isArray(value) ? value.join(',') : value;
  }
  return row;
}

const toTask = (r: Row): Task => ({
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
  completedAt: iso(r.completed_at),
  sortOrder: r.sort_order,
  timerStartedAt: iso(r.timer_started_at),
  seriesId: r.series_id,
  occurrenceDate: r.occurrence_date,
  source: r.source === 'agent' ? 'agent' : 'manual',
  agentName: r.agent_name,
  createdAt: isoAt(r.created_at),
  updatedAt: isoAt(r.updated_at),
});

const toSeries = (r: Row): TaskSeries => ({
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
  weekdays: String(r.weekdays).split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7),
  startDate: r.start_date,
  endDate: r.end_date,
  createdAt: isoAt(r.created_at),
  updatedAt: isoAt(r.updated_at),
});

const toReminder = (r: Row): Reminder => ({
  id: r.id,
  title: r.title,
  type: r.type,
  notes: r.notes,
  nextDueDate: r.next_due_date,
  dueTime: r.due_time,
  repeatKind: r.repeat_kind,
  repeatInterval: r.repeat_interval,
  untilReplied: r.until_replied,
  status: r.status,
  lastSentAt: iso(r.last_sent_at),
  snoozedUntil: r.snoozed_until,
  createdAt: isoAt(r.created_at),
  updatedAt: isoAt(r.updated_at),
});

const toType = (r: Row): CustomReminderType => ({ id: r.id, name: r.name, createdAt: isoAt(r.created_at), updatedAt: isoAt(r.updated_at) });

const toLeave = (r: Row): Leave => ({
  id: r.id,
  startDate: r.start_date,
  endDate: r.end_date,
  kind: r.kind,
  note: r.note,
  createdAt: isoAt(r.created_at),
  updatedAt: isoAt(r.updated_at),
});

const toComment = (r: Row): TaskComment => ({
  id: r.id,
  taskId: r.task_id,
  authorKind: r.author_kind,
  authorName: r.author_name,
  body: r.body,
  requestId: r.request_id,
  runId: r.run_id,
  createdAt: isoAt(r.created_at),
});

const toRun = (r: Row): AgentRun => ({
  id: r.id,
  taskId: r.task_id,
  kind: r.kind,
  status: r.status,
  startedAt: isoAt(r.started_at),
  finishedAt: iso(r.finished_at),
});

const toBridge = (r: Row): BridgeRequestRecord => ({
  requestId: r.request_id,
  kind: r.kind,
  payload: r.payload,
  taskId: r.task_id,
  createdAt: isoAt(r.created_at),
});

/** A whole task as a row, for moves and restores. */
const taskRow = (t: BackupData['tasks'][number]): Row => ({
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

const commentRow = (c: TaskComment & { deletedAt?: string | null }): Row => ({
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

/**
 * Key/value settings. Writes to a key go out one at a time and only the latest value waiting is
 * sent, so typing a name cannot end with an earlier letter arriving last.
 */
function settingsRepository(load: () => Promise<Record<string, string>>, save: (key: string, value: string) => Promise<unknown>): SettingsRepository {
  const waiting = new Map<string, string>();
  const sending = new Map<string, Promise<void>>();
  return {
    async getAll() {
      const stored = await load();
      return { ...stored, ...Object.fromEntries(waiting) };
    },
    set(key, value) {
      waiting.set(key, value);
      const current = sending.get(key);
      if (current) return current;
      const work = (async () => {
        try {
          for (let sent: string | undefined; waiting.has(key) && waiting.get(key) !== sent; ) {
            sent = waiting.get(key)!;
            await save(key, sent);
          }
        } finally {
          waiting.delete(key);
          sending.delete(key);
        }
      })();
      sending.set(key, work);
      return work;
    },
  };
}

/** Theme, name, formats and the last open space: the signed-in person's own, whatever spaces they have. */
export const userPreferences = (client: SupabaseClient, userId: string): SettingsRepository =>
  settingsRepository(
    async () => Object.fromEntries((await run(client.from('nudge_user_settings').select('key,value'))).map((r: Row) => [r.key, r.value])),
    (key, value) => run(client.from('nudge_user_settings').upsert({ user_id: userId, key, value }, { onConflict: 'user_id,key' })),
  );

export function createSupabaseRepositories(client: SupabaseClient, workspace: WorkspaceId): Repositories {
  const from = (table: string) => client.from(`nudge_${table}`);
  const select = (table: string): any => from(table).select('*').eq('workspace_id', workspace);
  const live = (table: string): any => select(table).is('deleted_at', null);

  /** The latest copy of each row this device knows, and when it arrived. */
  const seen = new Map<string, { row: Row; at: number }>();
  let clock = 0;
  /**
   * Runs a request and remembers its rows. An answer that left the server before a newer copy
   * arrived here (a slow list overtaken by a save) does not replace that copy.
   */
  const read = async (table: string, request: () => Promise<Row[]>): Promise<Row[]> => {
    const started = clock;
    const rows = await request();
    for (const row of rows) {
      const key = `${table}/${row.id ?? row.note_date}`;
      const known = seen.get(key);
      if (!known || row.revision >= known.row.revision || started >= known.at) seen.set(key, { row, at: ++clock });
    }
    return rows;
  };

  /** Every row of a query. `build` must give the rows a complete order. */
  const all = async (build: () => any): Promise<Row[]> => {
    const rows: Row[] = [];
    for (;;) {
      const page: Row[] = await run(build().range(rows.length, rows.length + PAGE - 1));
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  };

  const find = async (table: string, id: string): Promise<Row | null> => {
    const [row] = await read(table, () => run(live(table).eq('id', id)));
    return row ?? null;
  };

  /** Inserts unless a row with the same key exists; returns the new row or null. */
  const insertIfAbsent = async (table: string, row: Row, key = 'id'): Promise<Row | null> => {
    const [created] = await read(table, () =>
      run(
        from(table)
          .upsert({ workspace_id: workspace, ...row }, { onConflict: `workspace_id,${key}`, ignoreDuplicates: true })
          .select(),
      ),
    );
    return created ?? null;
  };

  /**
   * Creates whose reply never arrived, by content. Trying the same thing again reuses the id, so
   * a create that did reach the server is found instead of made twice.
   */
  const unconfirmed = new Map<string, string>();
  const create = async (table: string, row: Row, extra: Row = {}): Promise<Row> => {
    const signature = `${table}:${JSON.stringify(row)}`;
    const id = unconfirmed.get(signature) ?? crypto.randomUUID();
    unconfirmed.set(signature, id);
    const created = (await insertIfAbsent(table, { ...row, ...extra, id })) ?? (await find(table, id));
    unconfirmed.delete(signature);
    if (!created) throw new Error('This could not be saved. Try again.');
    return created;
  };

  /**
   * Applies a patch on top of whatever is stored now, unless it clashes with another device's
   * change. `basedOn` is the copy the user was looking at; without it, the last one read here.
   */
  const update = async (table: string, id: string, patch: Row, gone: string, basedOn?: Row): Promise<Row> => {
    let base = seen.get(`${table}/${id}`)?.row ?? (await find(table, id));
    if (!base) throw new Error(gone);
    const origin = basedOn ?? base;
    // Forms send every field; only what differs from what was on screen is a change.
    const changed = Object.fromEntries(Object.entries(patch).filter(([c, v]) => !same(c, v, origin[c])));
    let fresh = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const stored: Row = base;
      const remaining = Object.fromEntries(Object.entries(changed).filter(([c, v]) => !same(c, v, stored[c])));
      const columns = Object.keys(remaining);
      if (columns.length === 0 && fresh) return stored;
      if (columns.length > 0) {
        if (columns.some((c) => !same(c, stored[c], origin[c]))) {
          throw new ChangedElsewhereError('This changed on another device. Your change was not saved; check the latest version and try again.');
        }
        const [saved] = await read(table, () =>
          run(from(table).update(remaining).eq('workspace_id', workspace).eq('id', id).eq('revision', stored.revision).is('deleted_at', null).select()),
        );
        if (saved) return saved;
      }
      base = await find(table, id);
      fresh = true;
      if (!base) {
        seen.delete(`${table}/${id}`);
        throw new Error(gone);
      }
    }
    throw new ChangedElsewhereError('This keeps changing on another device. Try again in a moment.');
  };

  const softDelete = async (table: string, id: string) => {
    await run(from(table).update({ deleted_at: nowIso() }).eq('workspace_id', workspace).eq('id', id));
    seen.delete(`${table}/${id}`);
  };

  const upsert = async (table: string, row: Row, key = 'id') => {
    await read(table, () => run(from(table).upsert({ workspace_id: workspace, ...row }, { onConflict: `workspace_id,${key}` }).select()));
  };

  const tasks = async (filter: (query: any) => any): Promise<Task[]> =>
    (await read('tasks', () => all(() => filter(live('tasks')).order('sort_order').order('created_at').order('id')))).map(toTask);

  const newTask = (draft: TaskDraft, origin: TaskOrigin): Row => ({
    title: draft.title,
    description: draft.description,
    notes: draft.notes,
    task_date: draft.taskDate,
    week_start: draft.weekStart,
    start_time: draft.startTime,
    estimated_minutes: draft.estimatedMinutes,
    actual_minutes: draft.actualMinutes,
    priority: draft.priority,
    category: draft.category,
    source: origin.source,
    agent_name: origin.agentName,
  });

  const saveImage = (attachmentId: string, content: string) => {
    if (!content.startsWith('data:image/')) throw new Error('Only images can be attached.');
    if (content.length > IMAGE_MAX) throw new Error('This image is too large. Images can be up to 5 MB.');
    return run(from('attachment_files').upsert({ workspace_id: workspace, attachment_id: attachmentId, content }, { onConflict: 'workspace_id,attachment_id' }));
  };

  /** Attachments with their image as a data URL ('' when only the record exists, e.g. after a restore). */
  const listAttachments = async (taskId: string): Promise<Attachment[]> => {
    const rows = await all(() => live('attachments').eq('task_id', taskId).order('created_at').order('id'));
    return Promise.all(
      rows.map(async (r) => {
        const [file] = await run(select('attachment_files').eq('attachment_id', r.id));
        return { id: r.id, taskId: r.task_id, fileName: r.file_name, storedPath: file?.content ?? '', createdAt: isoAt(r.created_at) };
      }),
    );
  };

  const findBridge = async (key: string, value: string): Promise<BridgeRequestRecord | null> => {
    const [row] = await run(select('bridge_requests').eq(key, value).limit(1));
    return row ? toBridge(row) : null;
  };

  return {
    tasks: {
      async get(id) {
        const row = await find('tasks', id);
        return row && toTask(row);
      },
      listByDate: (date) => tasks((q) => q.eq('task_date', date)),
      listInRange: (first, last) => tasks((q) => q.gte('task_date', first).lte('task_date', last)),
      listOverdue: (before) => tasks((q) => q.lt('task_date', before).eq('status', 'pending')),
      listRunningTimers: () => tasks((q) => q.not('timer_started_at', 'is', null)),
      listUnscheduled(weekStart, includeEarlierPending) {
        const weekEnd = shiftDateKey(weekStart, 6);
        return tasks((q) =>
          includeEarlierPending
            ? q
                .is('task_date', null)
                .or(`and(week_start.gte.${weekStart},week_start.lte.${weekEnd}),and(status.eq.pending,week_start.lt.${weekStart})`)
            : q.is('task_date', null).gte('week_start', weekStart).lte('week_start', weekEnd),
        );
      },
      listPending: () => tasks((q) => q.eq('status', 'pending')),
      async listCompleted(fromIso, toIso) {
        const rows = await read('tasks', () =>
          all(() =>
            live('tasks').eq('status', 'completed').gte('completed_at', fromIso).lt('completed_at', toIso).order('completed_at', { ascending: false }).order('id'),
          ),
        );
        return rows.map(toTask);
      },
      async search(text, limit) {
        const rows = await read('tasks', () => run(client.rpc('nudge_search_tasks', { p_workspace: workspace, p_text: text, p_limit: limit })));
        return rows.map(toTask);
      },
      async create(draft, sortOrder) {
        return toTask(await create('tasks', newTask(draft, MANUAL_ORIGIN), { sort_order: sortOrder ?? Date.now() }));
      },
      async createWithId(id, draft, origin) {
        return (await insertIfAbsent('tasks', { ...newTask(draft, origin), id, sort_order: Date.now() })) !== null;
      },
      async restoreCopy(task) {
        await upsert('tasks', { ...taskRow({ ...task, deletedAt: null }), updated_at: nowIso() });
      },
      async createOccurrence(draft, seriesId, occurrenceDate) {
        const row = await insertIfAbsent(
          'tasks',
          {
            ...newTask(draft, MANUAL_ORIGIN),
            id: crypto.randomUUID(),
            sort_order: Date.now(),
            series_id: seriesId,
            occurrence_date: occurrenceDate,
          },
          'series_id,occurrence_date',
        );
        return row && toTask(row);
      },
      discardGenerated: (id) => run(client.rpc('nudge_discard_generated', { p_workspace: workspace, p_id: id })),
      listSeriesOccurrences: (seriesId, fromDate) => tasks((q) => q.eq('series_id', seriesId).gte('occurrence_date', fromDate)),
      async update(id, patch: TaskPatch, basedOn?: Task) {
        return toTask(await update('tasks', id, toRow(patch), 'This task no longer exists.', basedOn && toRow(basedOn)));
      },
      remove: (id) => softDelete('tasks', id),
    },

    attachments: {
      listForTask: listAttachments,
      async add(taskId, fileName, storedPath) {
        const id = crypto.randomUUID();
        // The image first: a record without its image would look like a broken attachment.
        await saveImage(id, storedPath);
        const row = await insertIfAbsent('attachments', { id, task_id: taskId, file_name: fileName });
        if (!row) throw new Error('The image could not be saved.');
        return { id, taskId, fileName, storedPath, createdAt: isoAt(row.created_at) };
      },
      async restoreCopy(a) {
        if (a.storedPath) await saveImage(a.id, a.storedPath);
        await upsert('attachments', { id: a.id, task_id: a.taskId, file_name: a.fileName, created_at: a.createdAt, deleted_at: null });
      },
      remove: (id) => softDelete('attachments', id),
    },

    comments: {
      async listForTask(taskId) {
        return (await all(() => live('comments').eq('task_id', taskId).order('created_at').order('seq'))).map(toComment);
      },
      async add(draft, requestId) {
        const row = {
          task_id: draft.taskId,
          author_kind: draft.authorKind,
          author_name: draft.authorName,
          body: draft.body,
          request_id: requestId ?? null,
          run_id: draft.runId ?? null,
        };
        if (!requestId) return toComment(await create('comments', row));
        const added = await insertIfAbsent('comments', { ...row, id: crypto.randomUUID() }, 'request_id');
        const stored = added ?? (await run(select('comments').eq('request_id', requestId)))[0];
        if (!stored) throw new Error('Could not save the comment.');
        return toComment(stored);
      },
      async getByRequest(requestId) {
        const [row] = await run(select('comments').eq('request_id', requestId));
        return row ? toComment(row) : null;
      },
      remove: (id) => softDelete('comments', id),
      // A runner's receipt belongs to its task in Agents and only the server may write one, so what
      // moves with a task is an ordinary comment marked as a copy (its own id: the original stays).
      restoreCopy: (comment) => upsert('comments', commentRow(comment.requestId?.startsWith('runner-result:')
        ? { ...comment, id: crypto.randomUUID(), requestId: null, authorName: 'Nudge Runner (copy)', deletedAt: null }
        : { ...comment, deletedAt: null })),
    },

    runs: {
      async start(taskId, kind, staleBefore) {
        const running = () => from('runs').update({ status: 'interrupted', finished_at: nowIso() }).eq('workspace_id', workspace).eq('task_id', taskId);
        await run(running().eq('status', 'running').lt('started_at', staleBefore));
        const reply = await from('runs').insert({ workspace_id: workspace, id: crypto.randomUUID(), task_id: taskId, kind, status: 'running' }).select();
        // The unique index allows one running run per task.
        if (reply.error?.code === '23505') return null;
        return toRun((await run(Promise.resolve(reply)))[0]);
      },
      async finish(id, status) {
        await run(from('runs').update({ status, finished_at: nowIso() }).eq('workspace_id', workspace).eq('id', id).eq('status', 'running'));
      },
      async listForTask(taskId) {
        return (await all(() => select('runs').eq('task_id', taskId).order('seq', { ascending: false }))).map(toRun);
      },
    },

    notes: {
      async get(date) {
        const [row] = await read('notes', () => run(select('notes').eq('note_date', date)));
        return row ? { date: row.note_date, note: row.note, updatedAt: isoAt(row.updated_at) } : null;
      },
      async save(date, note) {
        const base = seen.get(`notes/${date}`)?.row;
        let row: Row | null | undefined;
        if (base) {
          [row] = await read('notes', () =>
            run(from('notes').update({ note }).eq('workspace_id', workspace).eq('note_date', date).eq('revision', base.revision).select()),
          );
        } else row = await insertIfAbsent('notes', { note_date: date, note }, 'note_date');
        if (!row) {
          // Someone wrote it meanwhile. That copy now counts as seen, so saving again replaces it knowingly.
          [row] = await read('notes', () => run(select('notes').eq('note_date', date)));
          if (!row || row.note !== note) throw new ChangedElsewhereError('This note changed on another device.');
        }
        return { date, note, updatedAt: isoAt(row.updated_at) };
      },
    },

    reminders: {
      async list() {
        return (await read('reminders', () => all(() => live('reminders').order('next_due_date').order('created_at').order('id')))).map(toReminder);
      },
      create: async (draft) => toReminder(await create('reminders', toRow(draft))),
      async update(id, patch: ReminderPatch) {
        return toReminder(await update('reminders', id, toRow(patch), 'This reminder no longer exists.'));
      },
      remove: (id) => softDelete('reminders', id),
    },

    reminderTypes: {
      list: async () => (await read('reminder_types', () => all(() => live('reminder_types').order('name').order('id')))).map(toType),
      create: async (name) => toType(await create('reminder_types', { name })),
      rename: async (id, name) => toType(await update('reminder_types', id, { name }, 'This reminder type no longer exists.')),
      remove: (id) => softDelete('reminder_types', id),
    },

    series: {
      list: async () => (await read('series', () => all(() => live('series').order('created_at').order('id')))).map(toSeries),
      async get(id) {
        const row = await find('series', id);
        return row && toSeries(row);
      },
      create: async (draft) => toSeries(await create('series', toRow(draft))),
      update: async (id, patch: SeriesPatch) => toSeries(await update('series', id, toRow(patch), 'This repeating task no longer exists.')),
      remove: (id) => softDelete('series', id),
    },

    leaves: {
      list: async () => (await read('leaves', () => all(() => live('leaves').order('start_date').order('id')))).map(toLeave),
      create: async (draft: LeaveDraft) => toLeave(await create('leaves', toRow(draft))),
      update: async (id, draft) => toLeave(await update('leaves', id, toRow(draft), 'This leave no longer exists.')),
      remove: (id) => softDelete('leaves', id),
    },

    backup: {
      async exportAll(): Promise<BackupData> {
        const every = (table: string, key = 'id') => all(() => select(table).order(key));
        const deletable = <T>(rows: Row[], map: (r: Row) => T) => rows.map((r) => ({ ...map(r), deletedAt: iso(r.deleted_at) }));
        const [taskRows, attachments, notes, reminders, types, series, leaves, comments, settings] = await Promise.all([
          every('tasks'),
          every('attachments'),
          every('notes', 'note_date'),
          every('reminders'),
          every('reminder_types'),
          every('series'),
          every('leaves'),
          every('comments', 'seq'),
          every('settings', 'key'),
        ]);
        return {
          tasks: deletable(taskRows, toTask),
          // Records only, as on the Mac: images are not part of a backup.
          attachments: deletable(attachments, (r) => ({
            id: r.id,
            taskId: r.task_id,
            fileName: r.file_name,
            storedPath: `cloud/${r.id}`,
            createdAt: isoAt(r.created_at),
          })),
          notes: notes.map((r) => ({ date: r.note_date, note: r.note, updatedAt: isoAt(r.updated_at) })),
          reminders: deletable(reminders, toReminder),
          reminderTypes: deletable(types, toType),
          series: deletable(series, toSeries),
          leaves: deletable(leaves, toLeave),
          comments: deletable(comments, toComment),
          settings: Object.fromEntries(settings.map((r) => [r.key, r.value])),
        };
      },

      /** One transaction on the server: either everything is replaced or nothing changes. */
      async replaceAll(data) {
        const now = nowIso();
        const stamps = (r: { createdAt?: string; updatedAt?: string; deletedAt?: string | null }) => ({
          created_at: r.createdAt ?? now,
          updated_at: r.updatedAt ?? r.createdAt ?? now,
          deleted_at: r.deletedAt ?? null,
        });
        const taskIds = new Set(data.tasks.map((t) => t.id));
        const seriesIds = new Set(data.series.map((x) => x.id));
        const payload = {
          series: data.series.map((s) => ({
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
            ...stamps(s),
          })),
          tasks: data.tasks.map((t) => taskRow(t.seriesId && !seriesIds.has(t.seriesId) ? { ...t, seriesId: null, occurrenceDate: null } : t)),
          attachments: data.attachments.filter((a) => taskIds.has(a.taskId)).map((a) => ({
            id: a.id,
            task_id: a.taskId,
            file_name: a.fileName ?? '',
            created_at: a.createdAt ?? now,
            deleted_at: a.deletedAt ?? null,
          })),
          comments: (data.comments ?? []).filter((c) => taskIds.has(c.taskId)).map(commentRow),
          notes: data.notes.map((n) => ({ note_date: n.date, note: n.note, updated_at: n.updatedAt ?? now })),
          reminderTypes: data.reminderTypes.map((t) => ({ id: t.id, name: t.name, ...stamps(t) })),
          reminders: data.reminders.map((r) => ({
            id: r.id,
            title: r.title,
            type: r.type,
            notes: r.notes ?? '',
            next_due_date: r.nextDueDate,
            due_time: r.dueTime ?? null,
            repeat_kind: r.repeatKind ?? 'none',
            repeat_interval: r.repeatInterval ?? 1,
            until_replied: r.untilReplied ?? false,
            status: r.status ?? 'active',
            last_sent_at: r.lastSentAt ?? null,
            snoozed_until: r.snoozedUntil ?? null,
            ...stamps(r),
          })),
          leaves: (data.leaves ?? []).map((l) => ({
            id: l.id,
            start_date: l.startDate,
            end_date: l.endDate,
            kind: l.kind ?? 'annual',
            note: l.note ?? '',
            ...stamps(l),
          })),
          // Personal preferences in a Mac backup are not this workspace's data.
          settings: Object.entries(data.settings)
            .filter(([key]) => !SHARED_SETTING_KEYS.has(key))
            .map(([key, value]) => ({ key, value })),
        };
        await run(client.rpc('nudge_replace_workspace', { p_workspace: workspace, p_data: payload }));
        seen.clear();
      },
    },

    bridge: {
      async claim(record) {
        await insertIfAbsent(
          'bridge_requests',
          { request_id: record.requestId, kind: record.kind, payload: record.payload, task_id: record.taskId },
          'request_id',
        );
        const stored = await findBridge('request_id', record.requestId);
        if (!stored) throw new Error('Could not record the bridge request.');
        return stored;
      },
      get: (requestId) => findBridge('request_id', requestId),
      findByTask: (taskId) => findBridge('task_id', taskId),
    },

    settings: settingsRepository(
      async () => Object.fromEntries((await all(() => select('settings').order('key'))).map((r) => [r.key, r.value])),
      (key, value) => run(from('settings').upsert({ workspace_id: workspace, key, value }, { onConflict: 'workspace_id,key' })),
    ),
  };
}
