import { describe, expect, it } from 'vitest';
import {
  alertFor,
  describeRepeat,
  describeSnooze,
  dueReminders,
  markSentPatch,
  nextDueAfter,
  normalizeReminderDraft,
  reminderAlerts,
  reminderBucket,
  snoozeOptions,
  validateReminderDraft,
  emptyReminderDraft,
  sentLabelFor,
  typeLabel,
  typeOptions,
  validateTypeName,
  typeColor,
  dueTone,
} from './reminders';
import type { Reminder } from './types';

const reminder = (over: Partial<Reminder>): Reminder => ({
  id: 'r',
  title: 'Design review sign-off',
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

// Wednesday 11 November 2026.
const TODAY = '2026-11-11';
const NOW = '2026-11-11T10:00';

describe('reminder frequencies', () => {
  it('computes the next follow-up date', () => {
    expect(nextDueAfter({ repeatKind: 'daily', repeatInterval: 1 }, TODAY)).toBe('2026-11-12');
    expect(nextDueAfter({ repeatKind: 'weekly', repeatInterval: 1 }, TODAY)).toBe('2026-11-18');
    expect(nextDueAfter({ repeatKind: 'interval', repeatInterval: 3 }, TODAY)).toBe('2026-11-14');
    expect(nextDueAfter({ repeatKind: 'none', repeatInterval: 1 }, TODAY)).toBeNull();
    // Friday -> Monday.
    expect(nextDueAfter({ repeatKind: 'weekdays', repeatInterval: 1 }, '2026-11-13')).toBe('2026-11-16');
    expect(nextDueAfter({ repeatKind: 'weekdays', repeatInterval: 1 }, TODAY)).toBe('2026-11-12');
  });

  it('describes frequencies', () => {
    expect(describeRepeat({ repeatKind: 'weekdays', repeatInterval: 1, untilReplied: true })).toBe('Every weekday until replied');
    expect(describeRepeat({ repeatKind: 'weekly', repeatInterval: 1, untilReplied: false })).toBe('Every week');
    expect(describeRepeat({ repeatKind: 'interval', repeatInterval: 4, untilReplied: false })).toBe('Every 4 days');
  });

  it('validates new kinds and drops "until replied" on a one-off', () => {
    expect(validateReminderDraft({ ...emptyReminderDraft(TODAY), title: 'x', repeatKind: 'weekdays' })).toEqual([]);
    expect(normalizeReminderDraft({ ...emptyReminderDraft(TODAY), title: 'x', untilReplied: true }).untilReplied).toBe(false);
  });

  it('clears a snooze when marked as sent', () => {
    expect(markSentPatch(reminder({ snoozedUntil: '2026-11-11T15:00' }), TODAY).snoozedUntil).toBeNull();
  });
});

describe('reminder state', () => {
  it('sorts reminders into buckets', () => {
    expect(reminderBucket(reminder({}), TODAY, NOW)).toBe('due');
    expect(reminderBucket(reminder({ nextDueDate: '2026-11-09' }), TODAY, NOW)).toBe('due');
    expect(reminderBucket(reminder({ nextDueDate: '2026-11-12' }), TODAY, NOW)).toBe('upcoming');
    expect(reminderBucket(reminder({ snoozedUntil: '2026-11-11T13:00' }), TODAY, NOW)).toBe('snoozed');
    // An expired snooze is due again.
    expect(reminderBucket(reminder({ snoozedUntil: '2026-11-11T09:00' }), TODAY, NOW)).toBe('due');
    expect(reminderBucket(reminder({ status: 'paused' }), TODAY, NOW)).toBe('paused');
    expect(reminderBucket(reminder({ status: 'replied' }), TODAY, NOW)).toBe('finished');
    expect(dueReminders([reminder({}), reminder({ id: 'p', status: 'paused' })], TODAY, NOW).map((r) => r.id)).toEqual(['r']);
  });

  it('offers snooze times', () => {
    const options = snoozeOptions(new Date(2026, 10, 11, 10, 0));
    expect(options.map((o) => o.until)).toEqual(['2026-11-11T11:00', '2026-11-11T13:00', '2026-11-12T09:00', '2026-11-16T09:00']);
    expect(describeSnooze('2026-11-11T13:00', TODAY)).toBe('Snoozed until 1:00 PM');
    expect(describeSnooze('2026-11-12T09:00', TODAY)).toBe('Snoozed until Thu 12 Nov, 9:00 AM');
  });
});

describe('reminder alerts', () => {
  it('alerts on the due date at its time, or the default time', () => {
    expect(alertFor(reminder({ dueTime: '14:00' }), TODAY)).toMatchObject({ date: TODAY, time: '14:00', key: 'r|2026-11-11|14:00' });
    expect(alertFor(reminder({ nextDueDate: '2026-11-13' }), TODAY)).toMatchObject({ date: '2026-11-13', time: null });
  });

  it('nags again every day while a repeating follow-up is overdue', () => {
    const late = reminder({ nextDueDate: '2026-11-09' });
    expect(alertFor(late, TODAY)).toMatchObject({ date: TODAY, key: 'r|2026-11-11|default' });
    expect(alertFor(late, '2026-11-12')?.key).toBe('r|2026-11-12|default');
    expect(alertFor(late, TODAY)?.body).toContain('due since Mon 9 Nov');
  });

  it('does not nag again for an overdue one-off reminder', () => {
    expect(alertFor(reminder({ nextDueDate: '2026-11-09', repeatKind: 'none', untilReplied: false }), TODAY)?.date).toBe('2026-11-09');
  });

  it('uses the snooze time, and skips paused and finished reminders', () => {
    expect(alertFor(reminder({ snoozedUntil: '2026-11-11T15:30' }), TODAY)).toMatchObject({ date: TODAY, time: '15:30' });
    expect(alertFor(reminder({ status: 'paused' }), TODAY)).toBeNull();
    expect(alertFor(reminder({ status: 'replied' }), TODAY)).toBeNull();
  });

  it('only sends the next week of alerts', () => {
    const alerts = reminderAlerts([reminder({ id: 'a' }), reminder({ id: 'b', nextDueDate: '2026-12-20' })], TODAY);
    expect(alerts.map((a) => a.reminderId)).toEqual(['a']);
  });
});

describe('custom reminder types', () => {
  const custom = [{ id: 'c1', name: 'Approval', createdAt: '', updatedAt: '' }];

  it('labels built-in, custom and deleted types', () => {
    expect(typeLabel('email', custom)).toBe('Email');
    expect(typeLabel('c1', custom)).toBe('Approval');
    expect(typeLabel('gone', custom)).toBe('Other');
  });

  it('lists custom types between the built-ins and Other', () => {
    expect(typeOptions(custom).map((o) => o.label)).toEqual(['Email', 'Conversation', 'Meeting', 'Approval', 'Other']);
  });

  it('requires unique, non-empty names', () => {
    expect(validateTypeName('  ', custom)).toEqual(['Give the type a name.']);
    expect(validateTypeName('approval', custom)).toHaveLength(1);
    expect(validateTypeName('EMAIL', custom)).toHaveLength(1);
    expect(validateTypeName('Approval', custom, 'c1')).toEqual([]);
    expect(validateTypeName('Phone call', custom)).toEqual([]);
  });

  it('accepts a reminder with a custom type only when the type exists', () => {
    const draft = { ...emptyReminderDraft(TODAY), title: 'x', type: 'c1' };
    expect(validateReminderDraft(draft, custom)).toEqual([]);
    expect(validateReminderDraft(draft, [])).toEqual(['Choose a type.']);
  });

  it('uses the custom name in alerts and "Mark as done"', () => {
    expect(alertFor(reminder({ type: 'c1', repeatKind: 'none', untilReplied: false }), TODAY, custom)?.body).toBe('Approval reminder');
    expect(sentLabelFor('c1')).toBe('Mark as done');
    expect(sentLabelFor('email')).toBe('Mark as sent');
  });
});

describe('reminder colours and due state', () => {
  it('gives built-in types fixed colours and custom types a stable one', () => {
    expect(typeColor('email')).toBe('blue');
    expect(typeColor('meeting')).toBe('violet');
    expect(typeColor('other')).toBe('slate');
    const types = [
      { id: 'b', name: 'Second', createdAt: '2026-11-02T00:00:00Z', updatedAt: '' },
      { id: 'a', name: 'First', createdAt: '2026-11-01T00:00:00Z', updatedAt: '' },
    ];
    expect(typeColor('a', types)).toBe('amber');
    expect(typeColor('b', types)).toBe('pink');
    expect(typeColor('deleted', types)).toBe('slate');
  });

  it('classifies due state', () => {
    expect(dueTone(reminder({ nextDueDate: '2026-11-09' }), TODAY, NOW)).toBe('overdue');
    expect(dueTone(reminder({}), TODAY, NOW)).toBe('today');
    expect(dueTone(reminder({ nextDueDate: '2026-11-12' }), TODAY, NOW)).toBe('upcoming');
    expect(dueTone(reminder({ snoozedUntil: '2026-11-11T12:00' }), TODAY, NOW)).toBe('snoozed');
    expect(dueTone(reminder({ status: 'replied' }), TODAY, NOW)).toBe('finished');
  });
});
