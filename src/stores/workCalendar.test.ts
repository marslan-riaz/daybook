import { describe, expect, it } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import { makeBackup, parseBackup } from '@/domain/backup';
import { alertFor, reminderAlerts } from '@/domain/reminders';
import type { Reminder } from '@/domain/types';
import {
  DEFAULT_WORKING_DAYS,
  dayOff,
  describeWorkingDays,
  leaveLength,
  leaveWorkingDays,
  nextWorkingDay,
  parseWorkingDays,
  splitLeaves,
  validateLeaveDraft,
  type Leave,
  type WorkCalendar,
} from '@/domain/workCalendar';

// 2026-11-13 is a Friday, 14 Saturday, 15 Sunday, 16 Monday.
const leave = (startDate: string, endDate: string, over: Partial<Leave> = {}): Leave => ({
  id: `${startDate}-${endDate}`,
  startDate,
  endDate,
  kind: 'annual',
  note: '',
  createdAt: '',
  updatedAt: '',
  ...over,
});

const calendar = (leaves: Leave[] = []): WorkCalendar => ({ workingDays: DEFAULT_WORKING_DAYS, leaves });

const reminder = (over: Partial<Reminder>): Reminder => ({
  id: 'r',
  title: 'Follow up',
  type: 'email',
  notes: '',
  nextDueDate: '2026-11-13',
  dueTime: '15:00',
  repeatKind: 'none',
  repeatInterval: 1,
  untilReplied: false,
  status: 'active',
  lastSentAt: null,
  snoozedUntil: null,
  createdAt: '',
  updatedAt: '',
  ...over,
});

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

describe('working days and leave', () => {
  it('treats Saturday and Sunday as days off by default', () => {
    expect(dayOff('2026-11-13', calendar())).toBeNull();
    expect(dayOff('2026-11-14', calendar())).toBe('weekend');
    expect(dayOff('2026-11-15', calendar())).toBe('weekend');
    expect(describeWorkingDays(DEFAULT_WORKING_DAYS)).toBe('Monday to Friday');
  });

  it('marks leave days, inclusive', () => {
    const cal = calendar([leave('2026-11-16', '2026-11-18')]);
    expect(dayOff('2026-11-16', cal)).toBe('leave');
    expect(dayOff('2026-11-18', cal)).toBe('leave');
    expect(dayOff('2026-11-19', cal)).toBeNull();
  });

  it('finds the next working day across a weekend and a leave', () => {
    expect(nextWorkingDay('2026-11-13', calendar())).toBe('2026-11-13');
    expect(nextWorkingDay('2026-11-14', calendar())).toBe('2026-11-16');
    expect(nextWorkingDay('2026-11-14', calendar([leave('2026-11-16', '2026-11-17')]))).toBe('2026-11-18');
  });

  it('counts leave length and working days', () => {
    const l = leave('2026-11-12', '2026-11-17'); // Thu .. Tue
    expect(leaveLength(l)).toBe(6);
    expect(leaveWorkingDays(l, DEFAULT_WORKING_DAYS)).toBe(4);
  });

  it('reads the working-days setting and validates leave', () => {
    expect(parseWorkingDays(undefined)).toEqual([1, 2, 3, 4, 5]);
    expect(parseWorkingDays('7,1,2,3,4')).toEqual([1, 2, 3, 4, 7]);
    expect(parseWorkingDays('nonsense')).toEqual([1, 2, 3, 4, 5]);
    expect(validateLeaveDraft({ startDate: '2026-11-18', endDate: '2026-11-16', kind: 'annual', note: '' })).toHaveLength(1);
    expect(validateLeaveDraft({ startDate: '2026-11-16', endDate: '2026-11-18', kind: 'sick', note: '' })).toEqual([]);
  });

  it('splits upcoming and past leave', () => {
    const { current, past } = splitLeaves([leave('2026-11-01', '2026-11-03'), leave('2026-11-10', '2026-11-12'), leave('2026-12-01', '2026-12-02')], '2026-11-11');
    expect(current.map((l) => l.startDate)).toEqual(['2026-11-10', '2026-12-01']);
    expect(past.map((l) => l.startDate)).toEqual(['2026-11-01']);
  });
});

describe('notifications on days off', () => {
  it('holds a reminder due on Saturday until Monday, at the default time', () => {
    const alert = alertFor(reminder({ nextDueDate: '2026-11-14' }), '2026-11-13', [], calendar());
    expect(alert).toMatchObject({ date: '2026-11-16', time: null });
  });

  it('holds reminders during leave until the first working day after it', () => {
    const alert = alertFor(reminder({ nextDueDate: '2026-11-17' }), '2026-11-13', [], calendar([leave('2026-11-16', '2026-11-18')]));
    expect(alert?.date).toBe('2026-11-19');
  });

  it('keeps reminders on working days unchanged', () => {
    expect(alertFor(reminder({}), '2026-11-13', [], calendar())).toMatchObject({ date: '2026-11-13', time: '15:00' });
  });

  it('nags an overdue follow-up on the next working day, not at the weekend', () => {
    const followUp = reminder({ nextDueDate: '2026-11-12', repeatKind: 'daily', untilReplied: true });
    expect(alertFor(followUp, '2026-11-14', [], calendar())?.date).toBe('2026-11-16');
  });

  it('a one-off missed over a weekend alerts on Monday; one missed on a working day does not repeat', () => {
    expect(alertFor(reminder({ nextDueDate: '2026-11-14' }), '2026-11-16', [], calendar())?.date).toBe('2026-11-16');
    expect(alertFor(reminder({ nextDueDate: '2026-11-12' }), '2026-11-16', [], calendar())?.date).toBe('2026-11-12');
  });

  it('moves a snooze that ends on a day off', () => {
    expect(alertFor(reminder({ snoozedUntil: '2026-11-15T09:00' }), '2026-11-13', [], calendar())?.date).toBe('2026-11-16');
  });

  it('changes nothing when pausing on days off is turned off', () => {
    expect(reminderAlerts([reminder({ nextDueDate: '2026-11-14' })], '2026-11-13', [], null)[0].date).toBe('2026-11-14');
  });
});

describe('leave storage', () => {
  it('stores, edits, deletes and backs up leave', async () => {
    const store = memoryStore();
    const repos = createLocalRepositories(store);
    const created = await repos.leaves.create({ startDate: '2026-11-16', endDate: '2026-11-18', kind: 'annual', note: 'Trip' });
    await repos.leaves.update(created.id, { startDate: '2026-11-16', endDate: '2026-11-19', kind: 'annual', note: 'Trip' });
    expect((await createLocalRepositories(store).leaves.list())[0].endDate).toBe('2026-11-19');

    const file = parseBackup(JSON.stringify(makeBackup(await repos.backup.exportAll())));
    const target = createLocalRepositories(memoryStore());
    await target.backup.replaceAll(file.data);
    expect((await target.leaves.list()).map((l) => l.note)).toEqual(['Trip']);

    await repos.leaves.remove(created.id);
    expect(await repos.leaves.list()).toEqual([]);
  });

  it('reads older backups that have no leaves', () => {
    const parsed = parseBackup(JSON.stringify({ format: 'daybook-backup', version: 1, data: {} }));
    expect(parsed.data.leaves).toEqual([]);
  });
});
