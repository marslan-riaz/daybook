import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import { ensureOccurrences, listOverdue, mergeOnMove } from '@/stores/occurrences';
import {
  changedTemplateFields,
  defaultRule,
  describeRule,
  firstOccurrence,
  normalizeRule,
  occurrencesBetween,
  occursOn,
  seriesDraft,
  validateRule,
} from '@/domain/recurrence';
import { emptyDraft } from '@/domain/tasks';
import type { RepeatRule } from '@/domain/types';

const series = (rule: Partial<RepeatRule>, startDate = '2026-11-11', endDate: string | null = null) => ({
  kind: 'daily' as const,
  intervalDays: 1,
  weekdays: [] as number[],
  ...rule,
  startDate,
  endDate,
});

// 2026-11-09 is a Monday.
const WEEK = '2026-11-09';
const SUNDAY = '2026-11-15';

describe('repeat rules', () => {
  it('daily, from the start date, until the end date', () => {
    expect(occurrencesBetween(series({}, '2026-11-11', '2026-11-13'), WEEK, SUNDAY)).toEqual([
      '2026-11-11',
      '2026-11-12',
      '2026-11-13',
    ]);
  });

  it('weekdays skips the weekend', () => {
    expect(occurrencesBetween(series({ kind: 'weekdays' }, WEEK), WEEK, SUNDAY)).toHaveLength(5);
    expect(occursOn(series({ kind: 'weekdays' }, WEEK), '2026-11-14')).toBe(false);
  });

  it('weekly and selected days', () => {
    expect(occurrencesBetween(series({ kind: 'weekly', weekdays: [3] }, WEEK), WEEK, '2026-11-25')).toEqual([
      '2026-11-11',
      '2026-11-18',
      '2026-11-25',
    ]);
    expect(occurrencesBetween(series({ kind: 'days', weekdays: [1, 3, 5] }, WEEK), WEEK, SUNDAY)).toEqual([
      '2026-11-09',
      '2026-11-11',
      '2026-11-13',
    ]);
  });

  it('monthly uses the last day in shorter months', () => {
    const s = series({ kind: 'monthly' }, '2026-01-31');
    expect(occursOn(s, '2026-02-28')).toBe(true);
    expect(occursOn(s, '2026-03-31')).toBe(true);
    expect(occursOn(s, '2026-04-30')).toBe(true);
    expect(occursOn(s, '2026-03-30')).toBe(false);
    expect(occursOn(series({ kind: 'monthly' }, '2026-11-15'), '2026-12-15')).toBe(true);
  });

  it('every X days', () => {
    expect(occurrencesBetween(series({ kind: 'interval', intervalDays: 3 }), '2026-11-11', '2026-11-20')).toEqual([
      '2026-11-11',
      '2026-11-14',
      '2026-11-17',
      '2026-11-20',
    ]);
  });

  it('finds the first occurrence on or after a date', () => {
    expect(firstOccurrence(series({ kind: 'days', weekdays: [1] }, '2026-11-11'), '2026-11-11')).toBe('2026-11-16');
  });

  it('validates and normalises', () => {
    expect(validateRule({ kind: 'days', intervalDays: 1, weekdays: [] })).toEqual(['Pick at least one day.']);
    expect(validateRule({ kind: 'interval', intervalDays: 0, weekdays: [] })).toHaveLength(1);
    expect(validateRule(defaultRule('weekly', '2026-11-11'))).toEqual([]);
    expect(defaultRule('weekly', '2026-11-11').weekdays).toEqual([3]);
    expect(normalizeRule({ kind: 'days', intervalDays: 5, weekdays: [5, 1, 5] })).toEqual({
      kind: 'days',
      intervalDays: 1,
      weekdays: [1, 5],
    });
  });

  it('describes rules', () => {
    expect(describeRule({ kind: 'weekdays', intervalDays: 1, weekdays: [] }, WEEK)).toBe('Every weekday');
    expect(describeRule({ kind: 'weekly', intervalDays: 1, weekdays: [1] }, WEEK)).toBe('Every week on Monday');
    expect(describeRule({ kind: 'days', intervalDays: 1, weekdays: [1, 3, 5] }, WEEK)).toBe('Every Mon, Wed and Fri');
    expect(describeRule({ kind: 'monthly', intervalDays: 1, weekdays: [] }, '2026-11-02')).toBe('Every month on the 2nd');
    expect(describeRule({ kind: 'interval', intervalDays: 3, weekdays: [] }, WEEK)).toBe('Every 3 days');
  });

  it('lists only the shared fields that changed', () => {
    const before = { ...emptyDraft('2026-11-11'), title: 'A', estimatedMinutes: 30 };
    const after = { ...before, title: 'B', taskDate: '2026-11-12', actualMinutes: 50 };
    expect(changedTemplateFields(before, after)).toEqual({ title: 'B' });
  });
});

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

describe('occurrences', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 11, 9, 0)); // Wed 11 Nov 2026, local time
  });
  afterEach(() => vi.useRealTimers());

  const template = { ...emptyDraft('2026-11-11'), title: 'Stand-up', description: 'keep me', estimatedMinutes: 15 };

  it('moving a missed copy onto a day that has its own copy merges instead of doubling', async () => {
    const repos = createLocalRepositories(memoryStore());
    const s = await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-09'));
    const missed = (await repos.tasks.createOccurrence({ ...template, taskDate: '2026-11-10' }, s.id, '2026-11-10'))!;
    const today = (await repos.tasks.createOccurrence({ ...template }, s.id, '2026-11-11'))!;

    // Untouched missed copy: it is absorbed by today's copy.
    expect(await mergeOnMove(repos, missed, '2026-11-11')).toBe('merged');
    expect((await repos.tasks.listByDate('2026-11-11')).map((t) => t.id)).toEqual([today.id]);

    // A missed copy with time logged wins over today's untouched copy.
    const worked = (await repos.tasks.createOccurrence({ ...template, taskDate: '2026-11-09' }, s.id, '2026-11-09'))!;
    vi.setSystemTime(new Date(2026, 10, 11, 10, 0));
    const logged = await repos.tasks.update(worked.id, { actualMinutes: 20 });
    expect(await mergeOnMove(repos, logged, '2026-11-11')).toBe('move');
    await repos.tasks.update(worked.id, { taskDate: '2026-11-11' });
    expect((await repos.tasks.listByDate('2026-11-11')).map((t) => t.id)).toEqual([worked.id]);

    // Not part of a series, or not changing day: nothing happens.
    const plain = await repos.tasks.create({ ...template, taskDate: '2026-11-10' });
    expect(await mergeOnMove(repos, plain, '2026-11-11')).toBe('move');
    // An edit that also changes the day never drops the edited copy.
    const other = (await repos.tasks.createOccurrence({ ...template, taskDate: '2026-11-12' }, s.id, '2026-11-12'))!;
    expect(await mergeOnMove(repos, other, '2026-11-11', false)).toBe('move');
  });

  it('missed copies of a repeating task do not pile up in Overdue', async () => {
    const repos = createLocalRepositories(memoryStore());
    const s = await repos.series.create(seriesDraft(template, { kind: 'weekly', intervalDays: 1, weekdays: [1] }, '2026-11-02'));
    const old = (await repos.tasks.createOccurrence({ ...template, taskDate: '2026-11-02' }, s.id, '2026-11-02'))!;
    const last = (await repos.tasks.createOccurrence({ ...template, taskDate: '2026-11-09' }, s.id, '2026-11-09'))!;
    const plain = await repos.tasks.create({ ...template, taskDate: '2026-11-10' });
    // No copy today or later: only the latest missed copy shows.
    expect((await listOverdue(repos, '2026-11-11')).map((t) => t.id)).toEqual([last.id, plain.id]);

    // A copy is coming: missed untouched copies are hidden; one with time logged stays.
    await repos.tasks.createOccurrence({ ...template, taskDate: '2026-11-16' }, s.id, '2026-11-16');
    vi.setSystemTime(new Date(2026, 10, 11, 10, 0));
    await repos.tasks.update(old.id, { actualMinutes: 10 });
    expect((await listOverdue(repos, '2026-11-11')).map((t) => t.id)).toEqual([old.id, plain.id]);
  });

  it('never creates the same occurrence twice, even after it is deleted', async () => {
    const repos = createLocalRepositories(memoryStore());
    const s = await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-11'));
    expect(await repos.tasks.createOccurrence({ ...template }, s.id, '2026-11-11')).not.toBeNull();
    expect(await repos.tasks.createOccurrence({ ...template }, s.id, '2026-11-11')).toBeNull();
    const [task] = await repos.tasks.listByDate('2026-11-11');
    await repos.tasks.remove(task.id);
    expect(await repos.tasks.createOccurrence({ ...template }, s.id, '2026-11-11')).toBeNull();
  });

  it('generates from today onward only, once, with the template fields', async () => {
    const repos = createLocalRepositories(memoryStore());
    await repos.series.create(seriesDraft(template, { kind: 'weekdays', intervalDays: 1, weekdays: [] }, '2026-11-02'));
    expect(await ensureOccurrences(repos, WEEK, SUNDAY)).toBe(3); // Wed, Thu, Fri
    expect(await ensureOccurrences(repos, WEEK, SUNDAY)).toBe(0);
    expect(await repos.tasks.listByDate('2026-11-10')).toEqual([]);
    const [wed] = await repos.tasks.listByDate('2026-11-11');
    expect(wed).toMatchObject({ title: 'Stand-up', description: 'keep me', estimatedMinutes: 15, actualMinutes: 0, occurrenceDate: '2026-11-11', weekStart: WEEK });
  });

  it('does not regenerate an occurrence that was moved to another day', async () => {
    const repos = createLocalRepositories(memoryStore());
    await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-11'));
    await ensureOccurrences(repos, '2026-11-11', '2026-11-11');
    const [task] = await repos.tasks.listByDate('2026-11-11');
    vi.advanceTimersByTime(60_000); // the user edits it later
    await repos.tasks.update(task.id, { taskDate: '2026-11-12' });
    await ensureOccurrences(repos, '2026-11-11', '2026-11-12');
    expect(await repos.tasks.listByDate('2026-11-11')).toEqual([]);
    expect((await repos.tasks.listByDate('2026-11-12')).map((t) => t.occurrenceDate).sort()).toEqual(['2026-11-11', '2026-11-12']);
  });

  it('stops at the end date', async () => {
    const repos = createLocalRepositories(memoryStore());
    const s = await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-11'));
    await repos.series.update(s.id, { endDate: '2026-11-12' });
    expect(await ensureOccurrences(repos, WEEK, SUNDAY)).toBe(2);
  });
});

describe('repeating tasks and days off', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 11, 9, 0)); // Wed 11 Nov 2026
  });
  afterEach(() => vi.useRealTimers());

  const weekdaysOnly = { workingDays: [1, 2, 3, 4, 5], leaves: [] as { startDate: string; endDate: string; kind: 'annual' }[] };
  const template = { ...emptyDraft('2026-11-11'), title: 'Support Tickets', estimatedMinutes: 30 };
  const titlesByDay = async (repos: ReturnType<typeof createLocalRepositories>, from: string, to: string) =>
    (await repos.tasks.listInRange(from, to)).map((t) => `${t.taskDate}`).sort();

  it('skips weekends for an every-day task', async () => {
    const repos = createLocalRepositories(memoryStore());
    await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-11'));
    await ensureOccurrences(repos, '2026-11-11', '2026-11-17', weekdaysOnly);
    expect(await titlesByDay(repos, '2026-11-11', '2026-11-17')).toEqual(['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17']);
  });

  it('skips leave days, and fills them back in when the leave is removed', async () => {
    const repos = createLocalRepositories(memoryStore());
    await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-11'));
    const onLeave = { ...weekdaysOnly, leaves: [{ startDate: '2026-11-12', endDate: '2026-11-13', kind: 'annual' as const }] };
    await ensureOccurrences(repos, '2026-11-11', '2026-11-13', onLeave);
    expect(await titlesByDay(repos, '2026-11-11', '2026-11-13')).toEqual(['2026-11-11']);
    await ensureOccurrences(repos, '2026-11-11', '2026-11-13', weekdaysOnly);
    expect(await titlesByDay(repos, '2026-11-11', '2026-11-13')).toEqual(['2026-11-11', '2026-11-12', '2026-11-13']);
  });

  it('removes untouched weekend copies made before, but keeps ones the user touched', async () => {
    const repos = createLocalRepositories(memoryStore());
    await repos.series.create(seriesDraft(template, { kind: 'daily', intervalDays: 1, weekdays: [] }, '2026-11-11'));
    // Generated earlier without days off (as before this change).
    await ensureOccurrences(repos, '2026-11-14', '2026-11-15', { workingDays: [1, 2, 3, 4, 5, 6, 7], leaves: [] });
    const [saturday] = await repos.tasks.listByDate('2026-11-14');
    vi.advanceTimersByTime(60_000);
    await repos.tasks.update(saturday.id, { notes: 'I will work this Saturday' });
    await ensureOccurrences(repos, '2026-11-14', '2026-11-15', weekdaysOnly);
    expect(await titlesByDay(repos, '2026-11-14', '2026-11-15')).toEqual(['2026-11-14']);
  });

  it('keeps a weekend day chosen on purpose, and moves a monthly one off a weekend', async () => {
    const repos = createLocalRepositories(memoryStore());
    await repos.series.create(seriesDraft({ ...template, title: 'Saturday review' }, { kind: 'weekly', intervalDays: 1, weekdays: [6] }, '2026-11-14'));
    await repos.series.create(seriesDraft({ ...template, title: 'Month end' }, { kind: 'monthly', intervalDays: 1, weekdays: [] }, '2026-11-28'));
    await ensureOccurrences(repos, '2026-11-11', '2026-12-05', weekdaysOnly);
    const all = await repos.tasks.listInRange('2026-11-11', '2026-12-05');
    expect(all.filter((t) => t.title === 'Saturday review').map((t) => t.taskDate)).toEqual(['2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05']);
    // 28 Nov 2026 is a Saturday: it moves to Monday 30 Nov.
    expect(all.filter((t) => t.title === 'Month end').map((t) => [t.taskDate, t.occurrenceDate])).toEqual([['2026-11-30', '2026-11-28']]);
  });
});
