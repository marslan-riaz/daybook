import { afterEach, describe, expect, it } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import { BACKUP_FORMAT, makeBackup, parseBackup } from '@/domain/backup';
import { DEFAULT_DISPLAY_PREFS, setDisplayPrefs } from '@/domain/display';
import { allTasksTable, presetRange, taskTable, toCsv } from '@/domain/exportTable';
import { emptyDraft } from '@/domain/tasks';
import { formatDate, formatDayShort, formatLongDate, formatStartTime, weekKeys, weekStartOf } from '@/domain/time';
import type { Task } from '@/domain/types';

const task = (over: Partial<Task>): Task => ({
  ...emptyDraft('2026-11-11'),
  id: 'a',
  title: 'T',
  status: 'pending',
  completedAt: null,
  sortOrder: 0,
  timerStartedAt: null,
  seriesId: null,
  occurrenceDate: null,
  source: 'manual',
  agentName: null,
  createdAt: '2026-11-11T00:00:00.000Z',
  updatedAt: '2026-11-11T00:00:00.000Z',
  ...over,
});

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

afterEach(() => setDisplayPrefs(DEFAULT_DISPLAY_PREFS));

describe('display preferences', () => {
  it('formats times in 12 or 24 hours', () => {
    expect(formatStartTime('14:05')).toBe('2:05 PM');
    setDisplayPrefs({ timeFormat: '24h' });
    expect(formatStartTime('14:05')).toBe('14:05');
    expect(formatStartTime('9:05')).toBe('09:05');
  });

  it('formats dates in the chosen order', () => {
    expect(formatDate('2026-11-11')).toBe('11 Nov 2026');
    expect(formatDayShort('2026-11-11')).toBe('Wed 11 Nov');
    setDisplayPrefs({ dateOrder: 'mdy' });
    expect(formatDate('2026-11-11')).toBe('Nov 11, 2026');
    expect(formatLongDate('2026-11-11')).toBe('Wednesday, November 11, 2026');
    setDisplayPrefs({ dateOrder: 'iso' });
    expect(formatDate('2026-11-11')).toBe('2026-11-11');
  });

  it('starts weeks on Sunday when chosen', () => {
    expect(weekStartOf('2026-11-11')).toBe('2026-11-09');
    setDisplayPrefs({ weekStartsOn: 0 });
    expect(weekStartOf('2026-11-11')).toBe('2026-11-08');
    expect(weekKeys('2026-11-11')[6]).toBe('2026-11-14');
  });

  it('keeps unscheduled tasks visible after switching the week start', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    await tasks.create({ ...emptyDraft(null), title: 'Filed under Monday week', weekStart: '2026-11-09' });
    setDisplayPrefs({ weekStartsOn: 0 });
    const sundayWeek = weekStartOf('2026-11-11');
    expect((await tasks.listUnscheduled(sundayWeek, false)).map((t) => t.title)).toEqual(['Filed under Monday week']);
    expect(await tasks.listUnscheduled('2026-11-15', false)).toEqual([]);
  });
});

describe('export', () => {
  const tasks = [
    task({ id: '1', title: 'Report', taskDate: '2026-11-10', estimatedMinutes: 90, actualMinutes: 60, status: 'completed' }),
    task({ id: '2', title: 'Call, then "email"', taskDate: '2026-11-12', estimatedMinutes: 30, actualMinutes: 0, description: 'two\nlines' }),
    task({ id: '3', title: 'Outside range', taskDate: '2026-11-20' }),
    task({ id: '4', title: 'Unscheduled', taskDate: null }),
  ];
  const base = { from: '2026-11-09', to: '2026-11-15', pending: true, completed: true, description: false, notes: false, reminders: false };

  it('has one row per task in the range, with an hours total', () => {
    const table = taskTable(tasks, base);
    expect(table.rows.map((r) => r[1])).toEqual(['Report', 'Call, then "email"']);
    expect(table.totals?.slice(0, 2)).toEqual(['Total', '2 tasks']);
    expect(table.totals?.[6]).toBe(2); // 1.5h + 0.5h estimated
    expect(table.totals?.[7]).toBe(1); // 1h actual
  });

  it('includes only what was chosen', () => {
    expect(taskTable(tasks, { ...base, completed: false }).rows.map((r) => r[1])).toEqual(['Call, then "email"']);
    const withText = taskTable(tasks, { ...base, description: true, notes: true });
    expect(withText.columns.map((c) => c.label).slice(-2)).toEqual(['Description', 'Notes']);
  });

  it('computes preset ranges', () => {
    expect(presetRange('thisWeek', '2026-11-11')).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(presetRange('lastWeek', '2026-11-11')).toEqual({ from: '2026-11-02', to: '2026-11-08' });
    expect(presetRange('thisMonth', '2026-11-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('lastMonth', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('writes CSV with quoting', () => {
    const csv = toCsv(taskTable(tasks, { ...base, description: true }));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('Date,Task,Status,Priority,Category,Start time,Estimated (h),Actual (h),Description');
    expect(csv).toContain('"Call, then ""email"""');
    expect(csv).toContain('"two\nlines"');
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(allTasksTable(tasks).rows).toHaveLength(4);
  });
});

describe('backup', () => {
  it('round-trips everything, deleted records included', async () => {
    const source = createLocalRepositories(memoryStore());
    const kept = await source.tasks.create({ ...emptyDraft('2026-11-11'), title: 'Keep', description: 'details' });
    const gone = await source.tasks.create({ ...emptyDraft('2026-11-11'), title: 'Deleted' });
    await source.tasks.remove(gone.id);
    await source.reminderTypes.create('Approval');
    await source.notes.save('2026-11-10', 'Left off here');
    await source.settings.set('theme', 'dark');

    const file = JSON.parse(JSON.stringify(makeBackup(await source.backup.exportAll())));
    const parsed = parseBackup(JSON.stringify(file));

    const target = createLocalRepositories(memoryStore());
    await target.tasks.create({ ...emptyDraft('2026-11-11'), title: 'Will be replaced' });
    await target.backup.replaceAll(parsed.data);

    expect((await target.tasks.listByDate('2026-11-11')).map((t) => [t.id, t.title, t.description])).toEqual([[kept.id, 'Keep', 'details']]);
    expect((await target.backup.exportAll()).tasks.find((t) => t.id === gone.id)?.deletedAt).toBeTruthy();
    expect((await target.reminderTypes.list()).map((t) => t.name)).toEqual(['Approval']);
    expect((await target.notes.get('2026-11-10'))?.note).toBe('Left off here');
    expect(await target.settings.getAll()).toEqual({ theme: 'dark' });
  });

  it('rejects files that are not Nudge backups, with a clear reason', () => {
    expect(() => parseBackup('not json')).toThrow('not valid JSON');
    expect(() => parseBackup('{"hello":1}')).toThrow('not a Nudge backup');
    expect(() => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 99, data: {} }))).toThrow('newer version');
    expect(() => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, data: { tasks: [{ id: 1 }] } }))).toThrow(
      'damaged',
    );
  });

  it('fills in fields that older backups lack', () => {
    const old = { format: BACKUP_FORMAT, version: 1, data: { tasks: [{ id: 'x', title: 'Old', taskDate: '2026-11-11', estimatedMinutes: 0, actualMinutes: 0, createdAt: '2026-11-11T00:00:00Z' }] } };
    const parsed = parseBackup(JSON.stringify(old));
    expect(parsed.data.tasks[0]).toMatchObject({ weekStart: '2026-11-11', seriesId: null, occurrenceDate: null });
    expect(parsed.data.reminders).toEqual([]);
  });
});

describe('completed and search queries', () => {
  it('lists completed tasks in a time range, newest first', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    const a = await tasks.create({ ...emptyDraft('2026-11-10'), title: 'A' });
    const b = await tasks.create({ ...emptyDraft('2026-11-11'), title: 'B' });
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Open' });
    await tasks.update(a.id, { status: 'completed', completedAt: '2026-11-10T09:00:00.000Z' });
    await tasks.update(b.id, { status: 'completed', completedAt: '2026-11-11T09:00:00.000Z' });
    const found = await tasks.listCompleted('2026-11-10T00:00:00.000Z', '2026-11-12T00:00:00.000Z');
    expect(found.map((t) => t.title)).toEqual(['B', 'A']);
    expect(await tasks.listCompleted('2026-11-11T10:00:00.000Z', '2026-11-12T00:00:00.000Z')).toEqual([]);
  });

  it('searches titles, descriptions, notes and categories, ignoring case', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Support Tickets' });
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Other', notes: 'ask about support' });
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Nothing here' });
    expect((await tasks.search('support', 10)).map((t) => t.title).sort()).toEqual(['Other', 'Support Tickets']);
    expect(await tasks.search('support', 1)).toHaveLength(1);
  });
});
