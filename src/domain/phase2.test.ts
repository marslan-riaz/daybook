import { describe, expect, it } from 'vitest';
import { cleanLine, extractEstimate, findDuplicates, normalizeTitle, parseQuickImport } from './quickImport';
import { describeRepeat, followUpDraft, markSentPatch, normalizeReminderDraft, remindersForWeek } from './reminders';
import { emptyDraft, normalizeDraft, sortOrderBetween, withWeekStart } from './tasks';
import { weekStartOf } from './time';
import type { Reminder, Task } from './types';
import { UNSCHEDULED, buildBoard, dropPlacement } from './weekly';

const task = (over: Partial<Task>): Task => ({
  id: 'a',
  title: 'T',
  description: '',
  notes: '',
  taskDate: '2026-11-11',
  weekStart: '2026-11-09',
  startTime: null,
  estimatedMinutes: 30,
  actualMinutes: 0,
  priority: 'medium',
  category: '',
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

const reminder = (over: Partial<Reminder>): Reminder => ({
  id: 'r',
  title: 'R',
  type: 'email',
  notes: '',
  nextDueDate: '2026-11-11',
  dueTime: null,
  repeatKind: 'daily',
  repeatInterval: 1,
  untilReplied: true,
  status: 'active',
  lastSentAt: null,
  snoozedUntil: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...over,
});

const SAMPLE_PLAN = `1. Migrate the billing service 100% - 24 hours
2. Payment gateway for the permit service (8)
3. Training plan review (6)
4. Configuration testing for at least 1 service ()
5. Support Tickets (5)

Followups
1. Design review sign-off
2. Service name changes on the portal`;

describe('weeks', () => {
  it('starts weeks on Monday', () => {
    expect(weekStartOf('2026-11-11')).toBe('2026-11-09');
    expect(weekStartOf('2026-11-15')).toBe('2026-11-09');
    expect(weekStartOf('2026-11-16')).toBe('2026-11-16');
  });
  it('keeps weekStart in step with the date', () => {
    expect(withWeekStart({ taskDate: '2026-11-18' })).toEqual({ taskDate: '2026-11-18', weekStart: '2026-11-16' });
    expect(withWeekStart({ taskDate: null, weekStart: '2026-11-09' })).toEqual({ taskDate: null, weekStart: '2026-11-09' });
    expect(normalizeDraft({ ...emptyDraft('2026-11-20'), title: 'x' }).weekStart).toBe('2026-11-16');
    expect(normalizeDraft({ ...emptyDraft(null), weekStart: '2026-11-23', title: 'x' }).weekStart).toBe('2026-11-23');
  });
  it('puts a sort value between neighbours', () => {
    expect(sortOrderBetween(10, 20)).toBe(15);
    expect(sortOrderBetween(undefined, 20)).toBeLessThan(20);
    expect(sortOrderBetween(10, undefined)).toBeGreaterThan(10);
  });
});

describe('weekly board', () => {
  const days = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'];

  it('groups tasks into Unscheduled and days in sort order', () => {
    const board = buildBoard(
      [
        task({ id: 'u', taskDate: null }),
        task({ id: 'b', sortOrder: 2 }),
        task({ id: 'a', sortOrder: 1 }),
      ],
      days,
    );
    expect(board[UNSCHEDULED].map((t) => t.id)).toEqual(['u']);
    expect(board['2026-11-11'].map((t) => t.id)).toEqual(['a', 'b']);
    expect(board['2026-11-09']).toEqual([]);
  });

  it('places a task dropped on another day between its neighbours', () => {
    const moving = task({ id: 'm', taskDate: null, sortOrder: 5 });
    const ordered = [task({ id: 'x', sortOrder: 10 }), moving, task({ id: 'y', sortOrder: 20 })];
    expect(dropPlacement(moving, '2026-11-11', ordered, '2026-11-09')).toEqual({
      taskDate: '2026-11-11',
      weekStart: '2026-11-09',
      sortOrder: 15,
    });
  });

  it('moves a task back to Unscheduled', () => {
    const moving = task({ id: 'm', sortOrder: 5 });
    expect(dropPlacement(moving, UNSCHEDULED, [moving], '2026-11-09')).toMatchObject({ taskDate: null, weekStart: '2026-11-09' });
  });

  it('does nothing when a task is dropped where it was', () => {
    const a = task({ id: 'a', sortOrder: 1 });
    const b = task({ id: 'b', sortOrder: 2 });
    expect(dropPlacement(a, '2026-11-11', [a, b], '2026-11-09')).toBeNull();
  });

  it('reorders within a day', () => {
    const a = task({ id: 'a', sortOrder: 1 });
    const b = task({ id: 'b', sortOrder: 2 });
    expect(dropPlacement(a, '2026-11-11', [b, a], '2026-11-09')?.sortOrder).toBeGreaterThan(2);
  });

  it('pulls a carried-over task into this week when reordered in Unscheduled', () => {
    const old = task({ id: 'o', taskDate: null, weekStart: '2026-11-02', sortOrder: 1 });
    expect(dropPlacement(old, UNSCHEDULED, [old], '2026-11-09')).toMatchObject({ taskDate: null, weekStart: '2026-11-09' });
  });
});

describe('quick import', () => {
  it('reads estimates', () => {
    expect(extractEstimate('Migrate the billing service 100% - 24 hours')).toEqual({
      title: 'Migrate the billing service 100%',
      estimatedMinutes: 24 * 60,
    });
    expect(extractEstimate('Payments (8)')).toEqual({ title: 'Payments', estimatedMinutes: 480 });
    expect(extractEstimate('Thing ()')).toEqual({ title: 'Thing', estimatedMinutes: 0 });
    expect(extractEstimate('Thing (1.5)')).toEqual({ title: 'Thing', estimatedMinutes: 90 });
    expect(extractEstimate('Thing (30 min)')).toEqual({ title: 'Thing', estimatedMinutes: 30 });
    expect(extractEstimate('Phase - 2')).toEqual({ title: 'Phase - 2', estimatedMinutes: 0 });
    expect(extractEstimate('Plain title')).toEqual({ title: 'Plain title', estimatedMinutes: 0 });
  });

  it("parses a sample plan", () => {
    const { items, ignored } = parseQuickImport(SAMPLE_PLAN);
    expect(ignored).toEqual([]);
    expect(items.map((i) => [i.kind, i.title, i.estimatedMinutes])).toEqual([
      ['task', 'Migrate the billing service 100%', 1440],
      ['task', 'Payment gateway for the permit service', 480],
      ['task', 'Training plan review', 360],
      ['task', 'Configuration testing for at least 1 service', 0],
      ['task', 'Support Tickets', 300],
      ['reminder', 'Design review sign-off', 0],
      ['reminder', 'Service name changes on the portal', 0],
    ]);
    expect(items[5].line).toBe(8);
  });

  it('accepts heading variants and skips unnumbered task lines', () => {
    const { items, ignored } = parseQuickImport('This week\n1) One\nFollow-ups:\nCall Sara\n- Email Omar');
    expect(items.map((i) => `${i.kind}:${i.title}`)).toEqual(['task:One', 'reminder:Call Sara', 'reminder:Email Omar']);
    expect(ignored).toEqual([{ line: 1, text: 'This week' }]);
  });

  it('reads a plan pasted with wrapping quotes and invisible characters', () => {
    const pasted = `"1. Migrate the billing service 100% – 24 hours
2. Payment gateway for the permit service (8)
3.\u00a0Training plan review (6)
\u200b4. Configuration testing for at least 1 service ()
5. Support Tickets (5)



Followups
1. Design review sign-off
2. Service name changes on the portal"`;
    const { items, ignored } = parseQuickImport(pasted);
    expect(ignored).toEqual([]);
    expect(items.map((i) => [i.title, i.estimatedMinutes])).toEqual([
      ['Migrate the billing service 100%', 1440],
      ['Payment gateway for the permit service', 480],
      ['Training plan review', 360],
      ['Configuration testing for at least 1 service', 0],
      ['Support Tickets', 300],
      ['Design review sign-off', 0],
      ['Service name changes on the portal', 0],
    ]);
  });

  it('keeps quotes that belong to the title', () => {
    expect(cleanLine('1. Fix "Login" page')).toBe('1. Fix "Login" page');
    expect(cleanLine("1. Sam's report\"")).toBe("1. Sam's report");
    expect(cleanLine('“1. Wrapped in curly quotes”')).toBe('1. Wrapped in curly quotes');
  });

  it('normalises titles for comparison', () => {
    expect(normalizeTitle('  SUPPORT   Tickets!! ')).toBe('support tickets');
    expect(normalizeTitle('Support-tickets')).toBe('support tickets');
  });

  it('flags duplicates against tasks, reminders and the paste itself', () => {
    const { items } = parseQuickImport('1. Support Tickets (5)\n2. New thing\n3. support tickets\n4. new  THING.\nFollowups\n1. Design review sign-off');
    const reasons = findDuplicates(items, {
      tasks: [task({ title: 'Support tickets', taskDate: '2026-11-12' })],
      reminders: [reminder({ title: 'design review sign-off' })],
    });
    expect(reasons[0]).toBe('Already a task on Thu 12 Nov');
    expect(reasons[1]).toBeNull();
    expect(reasons[2]).toBe('Already a task on Thu 12 Nov');
    expect(reasons[3]).toBe('Repeated in the pasted text (line 2)');
    expect(reasons[4]).toBe('Already a reminder');
  });

  it('describes an unscheduled duplicate by its week', () => {
    const { items } = parseQuickImport('1. Report');
    expect(findDuplicates(items, { tasks: [task({ title: 'Report', taskDate: null })], reminders: [] })[0]).toBe(
      'Already a task in Unscheduled (week of 9 Nov)',
    );
  });
});

describe('reminders', () => {
  it('defaults follow-ups to every day until replied', () => {
    const draft = followUpDraft('Design review', '2026-11-11');
    expect(draft).toMatchObject({ repeatKind: 'daily', untilReplied: true, nextDueDate: '2026-11-11', type: 'email' });
    expect(describeRepeat(draft)).toBe('Every day until replied');
  });

  it('drops "until replied" on a one-off reminder', () => {
    expect(normalizeReminderDraft({ ...followUpDraft('x'), repeatKind: 'none' }).untilReplied).toBe(false);
  });

  it('schedules the next follow-up when marked as sent', () => {
    const now = new Date('2026-11-11T09:00:00Z');
    expect(markSentPatch(reminder({}), '2026-11-11', now)).toEqual({
      nextDueDate: '2026-11-12',
      lastSentAt: now.toISOString(),
      snoozedUntil: null,
    });
    expect(markSentPatch(reminder({ repeatKind: 'interval', repeatInterval: 3 }), '2026-11-11', now).nextDueDate).toBe(
      '2026-11-14',
    );
    expect(markSentPatch(reminder({ repeatKind: 'none' }), '2026-11-11', now).status).toBe('done');
  });

  it("lists this week's reminders, including overdue ones in the current week", () => {
    const list = [
      reminder({ id: 'late', nextDueDate: '2026-11-03' }),
      reminder({ id: 'in', nextDueDate: '2026-11-13' }),
      reminder({ id: 'next', nextDueDate: '2026-11-17' }),
      reminder({ id: 'replied', nextDueDate: '2026-11-12', status: 'replied' }),
    ];
    expect(remindersForWeek(list, '2026-11-09', '2026-11-11').map((r) => r.id)).toEqual(['late', 'in']);
    expect(remindersForWeek(list, '2026-11-16', '2026-11-11').map((r) => r.id)).toEqual(['next']);
  });
});
