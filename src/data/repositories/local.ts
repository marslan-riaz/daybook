import { shiftDateKey, weekStartOf } from '@/domain/time';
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
import { isUntouchedOccurrence, type Leave, type LeaveDraft } from '@/domain/workCalendar';
import type { BridgeRequestRecord, Repositories } from './types';

/**
 * Browser fallback used by `npm run dev` (no Tauri shell) and by tests.
 * Same contracts as the SQLite backend, stored as one JSON document.
 * The desktop app never uses this.
 */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface LocalData {
  tasks: (Task & { deletedAt?: string })[];
  attachments: (Attachment & { deletedAt?: string })[];
  notes: DailyNote[];
  reminders: (Reminder & { deletedAt?: string })[];
  series: (TaskSeries & { deletedAt?: string })[];
  reminderTypes: (CustomReminderType & { deletedAt?: string })[];
  leaves: (Leave & { deletedAt?: string })[];
  settings: Record<string, string>;
  bridgeRequests: BridgeRequestRecord[];
  comments: (TaskComment & { deletedAt?: string })[];
  runs: AgentRun[];
}

const DEFAULT_STORAGE_KEY = 'daybook.dev.v1';
const nowIso = () => new Date().toISOString();

export function createLocalRepositories(store: KeyValueStore, storageKey = DEFAULT_STORAGE_KEY): Repositories {
  const read = (): LocalData => {
    const empty: LocalData = { tasks: [], attachments: [], notes: [], reminders: [], series: [], reminderTypes: [], leaves: [], settings: {}, bridgeRequests: [], comments: [], runs: [] };
    try {
      const raw = store.getItem(storageKey);
      const data: LocalData = raw ? { ...empty, ...(JSON.parse(raw) as Partial<LocalData>) } : empty;
      // Data saved before weekStart existed (same backfill as migration 0002).
      for (const t of data.tasks) {
        if (!t.weekStart) t.weekStart = weekStartOf(t.taskDate ?? t.createdAt.slice(0, 10));
        t.seriesId ??= null;
        t.occurrenceDate ??= null;
        t.source ??= 'manual';
        t.agentName ??= null;
      }
      for (const r of data.reminders) r.snoozedUntil ??= null;
      for (const c of data.comments) c.runId ??= null;
      return data;
    } catch {
      return empty;
    }
  };
  const write = (data: LocalData) => store.setItem(storageKey, JSON.stringify(data));

  const live = () =>
    read()
      .tasks.filter((t) => !t.deletedAt)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));

  return {
    tasks: {
      listByDate: async (date) => live().filter((t) => t.taskDate === date),
      listInRange: async (from, to) => live().filter((t) => t.taskDate !== null && t.taskDate >= from && t.taskDate <= to),
      listOverdue: async (before) =>
        live().filter((t) => t.taskDate !== null && t.taskDate < before && t.status === 'pending'),
      listRunningTimers: async () => live().filter((t) => t.timerStartedAt !== null),
      listUnscheduled: async (weekStart, includeEarlierPending) => {
        const weekEnd = shiftDateKey(weekStart, 6);
        return live().filter(
          (t) =>
            t.taskDate === null &&
            ((t.weekStart >= weekStart && t.weekStart <= weekEnd) ||
              (includeEarlierPending && t.status === 'pending' && t.weekStart < weekStart)),
        );
      },
      listPending: async () => live().filter((t) => t.status === 'pending'),
      listCompleted: async (fromIso, toIso) =>
        live()
          .filter((t) => t.status === 'completed' && t.completedAt !== null && t.completedAt >= fromIso && t.completedAt < toIso)
          .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')),
      async search(text, limit) {
        const needle = text.toLowerCase();
        return live()
          .filter((t) => [t.title, t.description, t.notes, t.category].some((field) => field.toLowerCase().includes(needle)))
          .sort(
            (a, b) =>
              (b.taskDate ?? b.weekStart).localeCompare(a.taskDate ?? a.weekStart) || b.createdAt.localeCompare(a.createdAt),
          )
          .slice(0, limit);
      },
      async discardGenerated(id) {
        const data = read();
        const task = data.tasks.find((t) => t.id === id);
        const hasAttachments = data.attachments.some((a) => a.taskId === id);
        if (!task || task.deletedAt || hasAttachments || !isUntouchedOccurrence(task)) return false;
        data.tasks = data.tasks.filter((t) => t.id !== id);
        write(data);
        return true;
      },
      get: async (id) => live().find((t) => t.id === id) ?? null,

      listSeriesOccurrences: async (seriesId, fromDate) =>
        live().filter((t) => t.seriesId === seriesId && t.occurrenceDate !== null && t.occurrenceDate >= fromDate),

      async createOccurrence(draft: TaskDraft, seriesId: string, occurrenceDate: string) {
        const data = read();
        // Same rule as the SQLite unique index: deleted occurrences keep their slot.
        if (data.tasks.some((t) => t.seriesId === seriesId && t.occurrenceDate === occurrenceDate)) return null;
        const now = nowIso();
        const task: Task = {
          ...draft,
          id: crypto.randomUUID(),
          status: 'pending',
          completedAt: null,
          sortOrder: Date.now(),
          timerStartedAt: null,
          seriesId,
          occurrenceDate,
          ...MANUAL_ORIGIN,
          createdAt: now,
          updatedAt: now,
        };
        data.tasks.push(task);
        write(data);
        return task;
      },

      async restoreCopy(task: Task) {
        const data = read();
        const copy = { ...task, deletedAt: undefined, updatedAt: nowIso() };
        const index = data.tasks.findIndex((t) => t.id === task.id);
        if (index === -1) data.tasks.push(copy);
        else data.tasks[index] = copy;
        write(data);
      },

      async createWithId(id: string, draft: TaskDraft, origin: TaskOrigin) {
        const data = read();
        // Same rule as INSERT OR IGNORE: any existing row with this id, even deleted, wins.
        if (data.tasks.some((t) => t.id === id)) return false;
        const now = nowIso();
        data.tasks.push({
          ...draft,
          id,
          status: 'pending',
          completedAt: null,
          sortOrder: Date.now(),
          timerStartedAt: null,
          seriesId: null,
          occurrenceDate: null,
          ...origin,
          createdAt: now,
          updatedAt: now,
        });
        write(data);
        return true;
      },

      async create(draft: TaskDraft, sortOrder?: number) {
        const now = nowIso();
        const task: Task = {
          ...draft,
          id: crypto.randomUUID(),
          status: 'pending',
          completedAt: null,
          sortOrder: sortOrder ?? Date.now(),
          timerStartedAt: null,
          seriesId: null,
          occurrenceDate: null,
          ...MANUAL_ORIGIN,
          createdAt: now,
          updatedAt: now,
        };
        const data = read();
        data.tasks.push(task);
        write(data);
        return task;
      },

      async update(id: string, patch: TaskPatch) {
        const data = read();
        const index = data.tasks.findIndex((t) => t.id === id && !t.deletedAt);
        if (index === -1) throw new Error('This task no longer exists.');
        const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        data.tasks[index] = { ...data.tasks[index], ...defined, updatedAt: nowIso() };
        write(data);
        return data.tasks[index];
      },

      async remove(id: string) {
        const data = read();
        const task = data.tasks.find((t) => t.id === id);
        if (task) {
          task.deletedAt = nowIso();
          write(data);
        }
      },
    },

    attachments: {
      listForTask: async (taskId) => read().attachments.filter((a) => a.taskId === taskId && !a.deletedAt),
      async add(taskId, fileName, storedPath) {
        const attachment: Attachment = { id: crypto.randomUUID(), taskId, fileName, storedPath, createdAt: nowIso() };
        const data = read();
        data.attachments.push(attachment);
        write(data);
        return attachment;
      },
      async restoreCopy(attachment) {
        const data = read();
        const copy = { ...attachment, deletedAt: undefined };
        const index = data.attachments.findIndex((a) => a.id === attachment.id);
        if (index === -1) data.attachments.push(copy);
        else data.attachments[index] = copy;
        write(data);
      },
      async remove(id) {
        const data = read();
        const attachment = data.attachments.find((a) => a.id === id);
        if (attachment) {
          attachment.deletedAt = nowIso();
          write(data);
        }
      },
    },

    comments: {
      listForTask: async (taskId) =>
        read()
          .comments.filter((c) => c.taskId === taskId && !c.deletedAt)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt)), // stable: same-time comments keep the order they were posted
      async add(draft: CommentDraft, requestId?: string) {
        const data = read();
        if (requestId) {
          const existing = data.comments.find((c) => c.requestId === requestId);
          if (existing) return existing;
        }
        const comment: TaskComment = { ...draft, runId: draft.runId ?? null, id: crypto.randomUUID(), requestId: requestId ?? null, createdAt: nowIso() };
        data.comments.push(comment);
        write(data);
        return comment;
      },
      getByRequest: async (requestId) => read().comments.find((c) => c.requestId === requestId) ?? null,
      async remove(id) {
        const data = read();
        const comment = data.comments.find((c) => c.id === id);
        if (comment) {
          comment.deletedAt = nowIso();
          write(data);
        }
      },
      async restoreCopy(comment) {
        const data = read();
        const copy = { ...comment, deletedAt: undefined };
        const index = data.comments.findIndex((c) => c.id === comment.id);
        if (index === -1) data.comments.push(copy);
        else data.comments[index] = copy;
        write(data);
      },
    },

    runs: {
      // No await before the write: the check and the insert happen in one step.
      async start(taskId, kind, staleBefore) {
        const data = read();
        const now = nowIso();
        for (const run of data.runs) {
          if (run.taskId === taskId && run.status === 'running' && run.startedAt < staleBefore) {
            run.status = 'interrupted';
            run.finishedAt = now;
          }
        }
        if (data.runs.some((r) => r.taskId === taskId && r.status === 'running')) {
          write(data);
          return null;
        }
        const run: AgentRun = { id: crypto.randomUUID(), taskId, kind, status: 'running', startedAt: now, finishedAt: null };
        data.runs.push(run);
        write(data);
        return run;
      },
      async finish(id, status) {
        const data = read();
        const run = data.runs.find((r) => r.id === id && r.status === 'running');
        if (run) {
          run.status = status;
          run.finishedAt = nowIso();
          write(data);
        }
      },
      listForTask: async (taskId) =>
        read()
          .runs.filter((r) => r.taskId === taskId)
          .reverse(),
    },

    notes: {
      get: async (date) => read().notes.find((n) => n.date === date) ?? null,
      async save(date, note) {
        const data = read();
        const saved: DailyNote = { date, note, updatedAt: nowIso() };
        data.notes = [...data.notes.filter((n) => n.date !== date), saved];
        write(data);
        return saved;
      },
    },

    reminders: {
      list: async () =>
        read()
          .reminders.filter((r) => !r.deletedAt)
          .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate) || a.createdAt.localeCompare(b.createdAt)),
      async create(draft: ReminderDraft) {
        const now = nowIso();
        const reminder: Reminder = {
          ...draft,
          id: crypto.randomUUID(),
          status: 'active',
          lastSentAt: null,
          snoozedUntil: null,
          createdAt: now,
          updatedAt: now,
        };
        const data = read();
        data.reminders.push(reminder);
        write(data);
        return reminder;
      },
      async update(id: string, patch: ReminderPatch) {
        const data = read();
        const index = data.reminders.findIndex((r) => r.id === id && !r.deletedAt);
        if (index === -1) throw new Error('This reminder no longer exists.');
        const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        data.reminders[index] = { ...data.reminders[index], ...defined, updatedAt: nowIso() };
        write(data);
        return data.reminders[index];
      },
      async remove(id: string) {
        const data = read();
        const reminder = data.reminders.find((r) => r.id === id);
        if (reminder) {
          reminder.deletedAt = nowIso();
          write(data);
        }
      },
    },

    reminderTypes: {
      list: async () =>
        read()
          .reminderTypes.filter((t) => !t.deletedAt)
          .sort((a, b) => a.name.localeCompare(b.name)),
      async create(name: string) {
        const now = nowIso();
        const type: CustomReminderType = { id: crypto.randomUUID(), name, createdAt: now, updatedAt: now };
        const data = read();
        data.reminderTypes.push(type);
        write(data);
        return type;
      },
      async rename(id: string, name: string) {
        const data = read();
        const type = data.reminderTypes.find((t) => t.id === id && !t.deletedAt);
        if (!type) throw new Error('This reminder type no longer exists.');
        type.name = name;
        type.updatedAt = nowIso();
        write(data);
        return type;
      },
      async remove(id: string) {
        const data = read();
        const type = data.reminderTypes.find((t) => t.id === id);
        if (type) {
          type.deletedAt = nowIso();
          write(data);
        }
      },
    },

    series: {
      list: async () => read().series.filter((s) => !s.deletedAt),
      get: async (id) => read().series.find((s) => s.id === id && !s.deletedAt) ?? null,
      async create(draft: SeriesDraft) {
        const now = nowIso();
        const series: TaskSeries = { ...draft, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
        const data = read();
        data.series.push(series);
        write(data);
        return series;
      },
      async update(id: string, patch: SeriesPatch) {
        const data = read();
        const index = data.series.findIndex((s) => s.id === id && !s.deletedAt);
        if (index === -1) throw new Error('This repeating task no longer exists.');
        const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        data.series[index] = { ...data.series[index], ...defined, updatedAt: nowIso() };
        write(data);
        return data.series[index];
      },
      async remove(id: string) {
        const data = read();
        const series = data.series.find((s) => s.id === id);
        if (series) {
          series.deletedAt = nowIso();
          write(data);
        }
      },
    },

    leaves: {
      list: async () =>
        read()
          .leaves.filter((l) => !l.deletedAt)
          .sort((a, b) => a.startDate.localeCompare(b.startDate)),
      async create(draft: LeaveDraft) {
        const now = nowIso();
        const leave: Leave = { ...draft, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
        const data = read();
        data.leaves.push(leave);
        write(data);
        return leave;
      },
      async update(id: string, draft: LeaveDraft) {
        const data = read();
        const index = data.leaves.findIndex((l) => l.id === id && !l.deletedAt);
        if (index === -1) throw new Error('This leave no longer exists.');
        data.leaves[index] = { ...data.leaves[index], ...draft, updatedAt: nowIso() };
        write(data);
        return data.leaves[index];
      },
      async remove(id: string) {
        const data = read();
        const leave = data.leaves.find((l) => l.id === id);
        if (leave) {
          leave.deletedAt = nowIso();
          write(data);
        }
      },
    },

    backup: {
      async exportAll(): Promise<BackupData> {
        const d = read();
        return {
          tasks: d.tasks,
          attachments: d.attachments,
          notes: d.notes,
          reminders: d.reminders,
          reminderTypes: d.reminderTypes,
          series: d.series,
          leaves: d.leaves,
          comments: d.comments,
          settings: d.settings,
        };
      },
      async replaceAll(data: BackupData) {
        const toUndefined = <T extends { deletedAt?: string | null }>(row: T) => ({ ...row, deletedAt: row.deletedAt ?? undefined });
        // The bridge ledger is not part of a backup and survives a restore, as in SQLite.
        const { bridgeRequests } = read();
        write({
          bridgeRequests,
          // Run history is not part of a backup; a restore clears it, as in SQLite.
          runs: [],
          tasks: data.tasks.map(toUndefined),
          attachments: data.attachments.map(toUndefined),
          notes: data.notes,
          reminders: data.reminders.map(toUndefined),
          reminderTypes: data.reminderTypes.map(toUndefined),
          series: data.series.map(toUndefined),
          leaves: (data.leaves ?? []).map(toUndefined),
          comments: (data.comments ?? []).map(toUndefined),
          settings: data.settings,
        });
      },
    },

    bridge: {
      async claim(record) {
        const data = read();
        const existing = data.bridgeRequests.find((r) => r.requestId === record.requestId);
        if (existing) return existing;
        const stored: BridgeRequestRecord = { ...record, createdAt: nowIso() };
        data.bridgeRequests.push(stored);
        write(data);
        return stored;
      },
      get: async (requestId) => read().bridgeRequests.find((r) => r.requestId === requestId) ?? null,
      findByTask: async (taskId) => read().bridgeRequests.find((r) => r.taskId === taskId) ?? null,
    },

    settings: {
      getAll: async () => read().settings,
      async set(key, value) {
        const data = read();
        data.settings[key] = value;
        write(data);
      },
    },
  };
}
