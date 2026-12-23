import type { Attachment, CustomReminderType, DailyNote, Reminder, Task, TaskSeries, TaskComment } from './types';
import type { Leave } from './workCalendar';

/**
 * Backup file format. Every record is included, deleted ones too (with `deletedAt`),
 * so a restore gives back exactly what was there and keeps the "never recreate a
 * deleted occurrence" guarantee. Image files are not included, only their records.
 */

export const BACKUP_FORMAT = 'daybook-backup';
export const BACKUP_VERSION = 1;

type Deletable<T> = T & { deletedAt?: string | null };

export interface BackupData {
  tasks: Deletable<Task>[];
  attachments: Deletable<Attachment>[];
  notes: DailyNote[];
  reminders: Deletable<Reminder>[];
  reminderTypes: Deletable<CustomReminderType>[];
  series: Deletable<TaskSeries>[];
  leaves: Deletable<Leave>[];
  /** Missing in backups made before comments existed. */
  comments?: Deletable<TaskComment>[];
  settings: Record<string, string>;
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: BackupData;
}

export function makeBackup(data: BackupData, now = new Date()): BackupFile {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

export const backupCounts = (data: BackupData) => ({
  tasks: data.tasks.filter((t) => !t.deletedAt).length,
  reminders: data.reminders.filter((r) => !r.deletedAt).length,
  notes: data.notes.length,
  leaves: (data.leaves ?? []).filter((l) => !l.deletedAt).length,
});

class BackupError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => typeof v === 'string';
const strOrNull = (v: unknown) => v === null || v === undefined || typeof v === 'string';
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function list<T>(value: unknown, name: string, check: (item: Record<string, unknown>) => boolean): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new BackupError(`"${name}" is not a list.`);
  value.forEach((item, index) => {
    if (!isObject(item) || !check(item)) throw new BackupError(`Item ${index + 1} in "${name}" is not valid.`);
  });
  return value as T[];
}

/**
 * Reads a backup file's text. Throws an Error with a plain explanation when it is not
 * a Nudge backup or is damaged; fills in fields that older backups may lack.
 */
export function parseBackup(text: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Nudge backup (it is not valid JSON).');
  }
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT) throw new Error('This file is not a Nudge backup.');
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of Nudge.');
  }
  if (!isObject(raw.data)) throw new Error('The backup has no data.');
  const d = raw.data;
  try {
    const tasks = list<Deletable<Task>>(d.tasks, 'tasks', (t) => str(t.id) && str(t.title) && strOrNull(t.taskDate) && num(t.estimatedMinutes) && num(t.actualMinutes) && str(t.createdAt)).map(
      (t) => ({ ...t, weekStart: t.weekStart ?? (t.taskDate as string | null) ?? t.createdAt.slice(0, 10), seriesId: t.seriesId ?? null, occurrenceDate: t.occurrenceDate ?? null,
        // Backups made before task sources existed: every task was typed in the app.
        source: (t.source === 'agent' ? 'agent' : 'manual') as Task['source'], agentName: t.source === 'agent' && typeof t.agentName === 'string' ? t.agentName : null }),
    );
    const settings = d.settings === undefined ? {} : d.settings;
    if (!isObject(settings) || !Object.values(settings).every(str)) throw new BackupError('"settings" is not valid.');
    return {
      format: BACKUP_FORMAT,
      version: raw.version,
      exportedAt: str(raw.exportedAt) ? (raw.exportedAt as string) : '',
      data: {
        tasks,
        attachments: list(d.attachments, 'attachments', (a) => str(a.id) && str(a.taskId) && str(a.storedPath)),
        notes: list(d.notes, 'notes', (n) => str(n.date) && str(n.note)),
        reminders: list<Deletable<Reminder>>(d.reminders, 'reminders', (r) => str(r.id) && str(r.title) && str(r.nextDueDate)).map((r) => ({
          ...r,
          snoozedUntil: r.snoozedUntil ?? null,
        })),
        reminderTypes: list(d.reminderTypes, 'reminderTypes', (t) => str(t.id) && str(t.name)),
        series: list(d.series, 'series', (s) => str(s.id) && str(s.title) && str(s.kind) && str(s.startDate) && Array.isArray(s.weekdays)),
        // Added after the first backups; older files simply have none.
        comments: d.comments === undefined ? [] : list(d.comments, 'comments', (c) => str(c.id) && str(c.taskId) && str(c.body) && str(c.authorName) && (c.authorKind === 'agent' || c.authorKind === 'user') && str(c.createdAt)),
        leaves: list(d.leaves, 'leaves', (l) => str(l.id) && str(l.startDate) && str(l.endDate) && (l.endDate as string) >= (l.startDate as string)),
        settings: settings as Record<string, string>,
      },
    };
  } catch (error) {
    if (error instanceof BackupError) throw new Error(`The backup is damaged: ${error.message}`);
    throw error;
  }
}
