import { addDays, format, nextMonday } from 'date-fns';
import { nextWorkingDay, type WorkCalendar } from './workCalendar';
import { formatDayShort, formatStartTime, fromDateKey, shiftDateKey, todayKey } from './time';
import {
  REMINDER_REPEAT_KINDS,
  REMINDER_TYPES,
  type DateKey,
  type LocalDateTime,
  type Reminder,
  type ReminderDraft,
  type ReminderPatch,
  type BuiltInReminderType,
  type CustomReminderType,
  type ReminderType,
  type RepeatKind,
} from './types';

export const REMINDER_TYPE_LABEL: Record<BuiltInReminderType, string> = {
  email: 'Email',
  conversation: 'Conversation',
  meeting: 'Meeting',
  other: 'Other',
};

export const REPEAT_KIND_LABEL: Record<RepeatKind, string> = {
  none: 'Once',
  daily: 'Every day',
  weekdays: 'Every weekday (Mon–Fri)',
  weekly: 'Every week',
  interval: 'Every X days',
};

export const REMINDER_TITLE_MAX = 200;
export const TYPE_NAME_MAX = 40;

export const isBuiltInType = (type: string): type is BuiltInReminderType =>
  (REMINDER_TYPES as readonly string[]).includes(type);

/** The name to show for a type. A custom type that no longer exists shows as "Other". */
export function typeLabel(type: ReminderType, custom: CustomReminderType[] = []): string {
  if (isBuiltInType(type)) return REMINDER_TYPE_LABEL[type];
  return custom.find((t) => t.id === type)?.name ?? REMINDER_TYPE_LABEL.other;
}

/** Every type to offer, in order: Email, Conversation, Meeting, the user's own types, Other. */
export function typeOptions(custom: CustomReminderType[]): { value: ReminderType; label: string }[] {
  const builtIn = (type: BuiltInReminderType) => ({ value: type, label: REMINDER_TYPE_LABEL[type] });
  return [
    builtIn('email'),
    builtIn('conversation'),
    builtIn('meeting'),
    ...[...custom].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ value: t.id, label: t.name })),
    builtIn('other'),
  ];
}

/** Problems with a new or renamed type; names must be unique, ignoring case. */
export function validateTypeName(name: string, custom: CustomReminderType[], exceptId?: string): string[] {
  const clean = name.trim();
  if (!clean) return ['Give the type a name.'];
  if (clean.length > TYPE_NAME_MAX) return [`Keep the name under ${TYPE_NAME_MAX} characters.`];
  const lower = clean.toLowerCase();
  const taken =
    Object.values(REMINDER_TYPE_LABEL).some((label) => label.toLowerCase() === lower) ||
    custom.some((t) => t.id !== exceptId && t.name.toLowerCase() === lower);
  return taken ? [`There is already a type called "${clean}".`] : [];
}

/** Email reminders are "sent"; every other type is "done". */
export const sentLabelFor = (type: ReminderType) => (type === 'email' ? 'Mark as sent' : 'Mark as done');
const MAX_INTERVAL_DAYS = 365;
/** Snooze "until tomorrow" and "until next week" wake at this time. */
export const SNOOZE_MORNING = '09:00';

export function emptyReminderDraft(nextDueDate: DateKey = todayKey()): ReminderDraft {
  return {
    title: '',
    type: 'email',
    notes: '',
    nextDueDate,
    dueTime: null,
    repeatKind: 'none',
    repeatInterval: 1,
    untilReplied: false,
  };
}

/** The default for a follow-up: every day until a reply comes in. */
export function followUpDraft(title: string, nextDueDate: DateKey = todayKey()): ReminderDraft {
  return { ...emptyReminderDraft(nextDueDate), title, repeatKind: 'daily', untilReplied: true };
}

export function draftFromReminder(r: Reminder): ReminderDraft {
  const { title, type, notes, nextDueDate, dueTime, repeatKind, repeatInterval, untilReplied } = r;
  return { title, type, notes, nextDueDate, dueTime, repeatKind, repeatInterval, untilReplied };
}

/** `customTypes`: the user's types, so a reminder can use one of them. */
export function validateReminderDraft(draft: ReminderDraft, customTypes: CustomReminderType[] = []): string[] {
  const errors: string[] = [];
  const title = draft.title.trim();
  if (!title) errors.push('Give the reminder a title.');
  if (title.length > REMINDER_TITLE_MAX) errors.push(`Keep the title under ${REMINDER_TITLE_MAX} characters.`);
  if (!isBuiltInType(draft.type) && !customTypes.some((t) => t.id === draft.type)) errors.push('Choose a type.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.nextDueDate)) errors.push('The date is not valid.');
  if (draft.dueTime !== null && !/^\d{2}:\d{2}$/.test(draft.dueTime)) errors.push('The time is not valid.');
  if (!REMINDER_REPEAT_KINDS.includes(draft.repeatKind)) errors.push('Choose how often it repeats.');
  if (!Number.isInteger(draft.repeatInterval) || draft.repeatInterval < 1 || draft.repeatInterval > MAX_INTERVAL_DAYS) {
    errors.push(`Repeat every 1 to ${MAX_INTERVAL_DAYS} days.`);
  }
  return errors;
}

export const isRepeating = (r: Pick<Reminder, 'repeatKind'>) => r.repeatKind !== 'none';

export function normalizeReminderDraft(draft: ReminderDraft): ReminderDraft {
  return {
    ...draft,
    title: draft.title.trim(),
    dueTime: draft.dueTime || null,
    repeatInterval: draft.repeatKind === 'interval' ? draft.repeatInterval : 1,
    // "Until replied" only means something for a repeating reminder.
    untilReplied: isRepeating(draft) && draft.untilReplied,
  };
}

/** The next follow-up date after `from`, or null for a one-off reminder. */
export function nextDueAfter(r: Pick<Reminder, 'repeatKind' | 'repeatInterval'>, from: DateKey): DateKey | null {
  switch (r.repeatKind) {
    case 'none':
      return null;
    case 'daily':
      return shiftDateKey(from, 1);
    case 'weekly':
      return shiftDateKey(from, 7);
    case 'interval':
      return shiftDateKey(from, Math.max(1, r.repeatInterval));
    case 'weekdays': {
      let next = shiftDateKey(from, 1);
      while ([0, 6].includes(fromDateKey(next).getDay())) next = shiftDateKey(next, 1);
      return next;
    }
  }
}

/** "Every day until replied", "Every 3 days", "Every weekday", "Once". */
export function describeRepeat(r: Pick<Reminder, 'repeatKind' | 'repeatInterval' | 'untilReplied'>): string {
  let base: string;
  switch (r.repeatKind) {
    case 'none':
      return 'Once';
    case 'daily':
      base = 'Every day';
      break;
    case 'weekdays':
      base = 'Every weekday';
      break;
    case 'weekly':
      base = 'Every week';
      break;
    case 'interval':
      base = r.repeatInterval === 1 ? 'Every day' : `Every ${r.repeatInterval} days`;
      break;
  }
  return r.untilReplied ? `${base} until replied` : base;
}

/**
 * "Mark as sent" (or done): a repeating reminder moves to its next follow-up date,
 * counted from today; a one-off reminder is finished. Any snooze is cleared.
 */
export function markSentPatch(r: Reminder, today: DateKey = todayKey(), now = new Date()): ReminderPatch {
  const next = nextDueAfter(r, today);
  const lastSentAt = now.toISOString();
  if (next === null) return { status: 'done', lastSentAt, snoozedUntil: null };
  return { nextDueDate: next, lastSentAt, snoozedUntil: null };
}

export const toLocalDateTime = (date: Date): LocalDateTime => format(date, "yyyy-MM-dd'T'HH:mm");

export const isSnoozed = (r: Pick<Reminder, 'snoozedUntil'>, nowLocal: LocalDateTime) =>
  r.snoozedUntil !== null && r.snoozedUntil > nowLocal;

export type ReminderBucket = 'due' | 'snoozed' | 'upcoming' | 'paused' | 'finished';

export function reminderBucket(r: Reminder, today: DateKey, nowLocal: LocalDateTime): ReminderBucket {
  if (r.status === 'replied' || r.status === 'done') return 'finished';
  if (r.status === 'paused') return 'paused';
  if (isSnoozed(r, nowLocal)) return 'snoozed';
  return r.nextDueDate <= today ? 'due' : 'upcoming';
}

/** Active reminders due today or earlier and not snoozed. */
export const dueReminders = (reminders: Reminder[], today: DateKey, nowLocal: LocalDateTime) =>
  reminders.filter((r) => reminderBucket(r, today, nowLocal) === 'due');

export function snoozeOptions(now: Date): { label: string; until: LocalDateTime }[] {
  const morning = (date: Date) => `${format(date, 'yyyy-MM-dd')}T${SNOOZE_MORNING}`;
  return [
    { label: '1 hour', until: toLocalDateTime(new Date(now.getTime() + 60 * 60 * 1000)) },
    { label: '3 hours', until: toLocalDateTime(new Date(now.getTime() + 3 * 60 * 60 * 1000)) },
    { label: `Tomorrow, ${formatStartTime(SNOOZE_MORNING)}`, until: morning(addDays(now, 1)) },
    { label: `Next Monday, ${formatStartTime(SNOOZE_MORNING)}`, until: morning(nextMonday(now)) },
  ];
}

/** "Snoozed until 3:30 PM" or "Snoozed until Thu 12 Nov, 9:00 AM". */
export function describeSnooze(until: LocalDateTime, today: DateKey): string {
  const [date, time] = until.split('T');
  const at = formatStartTime(time);
  return date === today ? `Snoozed until ${at}` : `Snoozed until ${formatDayShort(date)}, ${at}`;
}

/** One alert for the desktop scheduler. `time: null` means the default reminder time. */
export interface ReminderAlert {
  /** Changes whenever the alert moment changes, so each moment alerts once. */
  key: string;
  reminderId: string;
  title: string;
  body: string;
  date: DateKey;
  time: string | null;
}

/**
 * When the reminder should alert next:
 * - a snooze wins;
 * - a repeating reminder that is overdue alerts again today (it nags daily until
 *   it is marked as sent or replied);
 * - otherwise on its due date, at its time (or the default time).
 */
export function alertFor(
  r: Reminder,
  today: DateKey,
  customTypes: CustomReminderType[] = [],
  /** When given, an alert on a day off (weekend, leave) moves to the next working day. */
  calendar: WorkCalendar | null = null,
): ReminderAlert | null {
  if (r.status !== 'active') return null;
  let date: DateKey;
  let time: string | null;
  if (r.snoozedUntil) {
    [date, time] = r.snoozedUntil.split('T');
  } else {
    date = isRepeating(r) && r.nextDueDate < today ? today : r.nextDueDate;
    time = r.dueTime;
  }
  if (calendar) {
    // Held over a day off: alert on the first working day after it, at the default time.
    const working = nextWorkingDay(date, calendar);
    if (working !== date) {
      date = working;
      time = null;
    }
  }
  const overdue = r.nextDueDate < today;
  const kind = typeLabel(r.type, customTypes);
  const body = [
    overdue ? `${kind} follow-up, due since ${formatDayShort(r.nextDueDate)}` : `${kind} reminder`,
    r.untilReplied ? 'repeats until you get a reply' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    key: `${r.id}|${date}|${time ?? 'default'}`,
    reminderId: r.id,
    title: r.title,
    body,
    date,
    time,
  };
}

/** Alerts for every active reminder due within the next week (the scheduler checks the rest later). */
export function reminderAlerts(
  reminders: Reminder[],
  today: DateKey = todayKey(),
  customTypes: CustomReminderType[] = [],
  calendar: WorkCalendar | null = null,
): ReminderAlert[] {
  const horizon = shiftDateKey(today, 7);
  return reminders
    .map((r) => alertFor(r, today, customTypes, calendar))
    .filter((a): a is ReminderAlert => a !== null && a.date <= horizon);
}

const byDue = (a: Reminder, b: Reminder) =>
  a.nextDueDate.localeCompare(b.nextDueDate) ||
  (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') ||
  a.createdAt.localeCompare(b.createdAt);

export const sortByDue = (reminders: Reminder[]) => [...reminders].sort(byDue);

/**
 * Active reminders due in the week starting `weekStart`. When that week contains
 * `today`, reminders already past due are included too, so nothing is missed.
 */
export function remindersForWeek(reminders: Reminder[], weekStart: DateKey, today: DateKey = todayKey()): Reminder[] {
  const weekEnd = shiftDateKey(weekStart, 6);
  const isCurrentWeek = today >= weekStart && today <= weekEnd;
  return reminders
    .filter((r) => r.status === 'active')
    .filter((r) => r.nextDueDate <= weekEnd && (r.nextDueDate >= weekStart || isCurrentWeek))
    .sort(byDue);
}

/** Reminders that are not finished (active or paused). */
export const isOpenReminder = (r: Reminder) => r.status === 'active' || r.status === 'paused';

/** Colour tags available to reminder types (defined as tokens in index.css). */
export type TagColor = 'blue' | 'teal' | 'violet' | 'amber' | 'pink' | 'slate';

const BUILT_IN_COLOR: Record<BuiltInReminderType, TagColor> = {
  email: 'blue',
  conversation: 'teal',
  meeting: 'violet',
  other: 'slate',
};

const CUSTOM_COLORS: TagColor[] = ['amber', 'pink', 'teal', 'violet', 'blue'];

/**
 * A stable colour per type. Built-ins are fixed; the user's own types take colours in
 * the order they were created, starting with the ones the built-ins do not use.
 */
export function typeColor(type: ReminderType, custom: CustomReminderType[] = []): TagColor {
  if (isBuiltInType(type)) return BUILT_IN_COLOR[type];
  const ordered = [...custom].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const index = ordered.findIndex((t) => t.id === type);
  return index === -1 ? 'slate' : CUSTOM_COLORS[index % CUSTOM_COLORS.length];
}

/** How a reminder's timing should be shown: drives the coloured due badge. */
export type DueTone = 'overdue' | 'today' | 'upcoming' | 'snoozed' | 'paused' | 'finished';

export function dueTone(r: Reminder, today: DateKey, nowLocal: LocalDateTime): DueTone {
  const bucket = reminderBucket(r, today, nowLocal);
  if (bucket === 'finished' || bucket === 'paused' || bucket === 'snoozed' || bucket === 'upcoming') return bucket;
  return r.nextDueDate < today ? 'overdue' : 'today';
}
