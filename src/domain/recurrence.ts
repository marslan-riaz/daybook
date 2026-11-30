import { differenceInCalendarDays, format, getDaysInMonth, getISODay } from 'date-fns';
import { fromDateKey, shiftDateKey } from './time';
import {
  TASK_REPEAT_KINDS,
  type DateKey,
  type RepeatRule,
  type SeriesDraft,
  type SeriesTemplate,
  type TaskDraft,
  type TaskRepeatKind,
  type TaskSeries,
} from './types';

/**
 * Recurring tasks. A series stores a rule and a template; occurrences are normal
 * tasks created for the dates the rule produces. Storage guarantees one row per
 * (series, date), so generating the same range twice never duplicates anything.
 */

export const REPEAT_KIND_LABEL: Record<TaskRepeatKind, string> = {
  daily: 'Every day',
  weekdays: 'Every weekday (Mon–Fri)',
  weekly: 'Every week',
  days: 'On selected days',
  monthly: 'Every month',
  interval: 'Every X days',
};

/** Monday-first, ISO numbering. */
export const WEEKDAYS: { iso: number; short: string; long: string }[] = [
  { iso: 1, short: 'Mon', long: 'Monday' },
  { iso: 2, short: 'Tue', long: 'Tuesday' },
  { iso: 3, short: 'Wed', long: 'Wednesday' },
  { iso: 4, short: 'Thu', long: 'Thursday' },
  { iso: 5, short: 'Fri', long: 'Friday' },
  { iso: 6, short: 'Sat', long: 'Saturday' },
  { iso: 7, short: 'Sun', long: 'Sunday' },
];

const MAX_INTERVAL_DAYS = 365;
/** How far ahead to look for the first occurrence of a new series. */
const SEARCH_DAYS = 400;

export const isoWeekday = (key: DateKey): number => getISODay(fromDateKey(key));

/** A sensible rule of `kind` for a series starting on `date`. */
export function defaultRule(kind: TaskRepeatKind, date: DateKey): RepeatRule {
  const weekday = isoWeekday(date);
  return { kind, intervalDays: kind === 'interval' ? 2 : 1, weekdays: kind === 'weekly' || kind === 'days' ? [weekday] : [] };
}

export function validateRule(rule: RepeatRule): string[] {
  const errors: string[] = [];
  if (!TASK_REPEAT_KINDS.includes(rule.kind)) errors.push('Choose how the task repeats.');
  if (rule.kind === 'interval' && (!Number.isInteger(rule.intervalDays) || rule.intervalDays < 1 || rule.intervalDays > MAX_INTERVAL_DAYS)) {
    errors.push(`Repeat every 1 to ${MAX_INTERVAL_DAYS} days.`);
  }
  if ((rule.kind === 'weekly' || rule.kind === 'days') && rule.weekdays.length === 0) errors.push('Pick at least one day.');
  if (rule.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) errors.push('A weekday is not valid.');
  return errors;
}

/** Keeps only what the kind uses, so stored rules stay tidy. */
export function normalizeRule(rule: RepeatRule): RepeatRule {
  const weekdays = [...new Set(rule.weekdays)].sort((a, b) => a - b);
  return {
    kind: rule.kind,
    intervalDays: rule.kind === 'interval' ? rule.intervalDays : 1,
    weekdays: rule.kind === 'weekly' ? weekdays.slice(0, 1) : rule.kind === 'days' ? weekdays : [],
  };
}

/** Whether the series has an occurrence on `date`. */
export function occursOn(series: RepeatRule & Pick<SeriesDraft, 'startDate' | 'endDate'>, date: DateKey): boolean {
  if (date < series.startDate) return false;
  if (series.endDate !== null && date > series.endDate) return false;
  switch (series.kind) {
    case 'daily':
      return true;
    case 'weekdays':
      return isoWeekday(date) <= 5;
    case 'weekly':
    case 'days':
      return series.weekdays.includes(isoWeekday(date));
    case 'monthly': {
      // The start date's day of the month; in shorter months, the last day.
      const wanted = fromDateKey(series.startDate).getDate();
      const day = fromDateKey(date);
      return day.getDate() === Math.min(wanted, getDaysInMonth(day));
    }
    case 'interval':
      return differenceInCalendarDays(fromDateKey(date), fromDateKey(series.startDate)) % Math.max(1, series.intervalDays) === 0;
  }
}

/** Every occurrence date in `[from, to]`, inclusive. */
export function occurrencesBetween(
  series: RepeatRule & Pick<SeriesDraft, 'startDate' | 'endDate'>,
  from: DateKey,
  to: DateKey,
): DateKey[] {
  const dates: DateKey[] = [];
  let date = from < series.startDate ? series.startDate : from;
  while (date <= to) {
    if (occursOn(series, date)) dates.push(date);
    date = shiftDateKey(date, 1);
  }
  return dates;
}

/** The first occurrence on or after `from`, or null if there is none soon. */
export function firstOccurrence(series: RepeatRule & Pick<SeriesDraft, 'startDate' | 'endDate'>, from: DateKey): DateKey | null {
  return occurrencesBetween(series, from, shiftDateKey(from, SEARCH_DAYS))[0] ?? null;
}

const ordinal = (n: number) => {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};

/** "Every weekday", "Every week on Monday", "Every Mon, Wed and Fri", "Every month on the 15th", "Every 3 days". */
export function describeRule(rule: RepeatRule, startDate: DateKey): string {
  const names = (iso: number[], key: 'short' | 'long') =>
    iso.map((d) => WEEKDAYS.find((w) => w.iso === d)?.[key] ?? '').filter(Boolean);
  switch (rule.kind) {
    case 'daily':
      return 'Every day';
    case 'weekdays':
      return 'Every weekday';
    case 'weekly':
      return `Every week on ${names(rule.weekdays, 'long')[0] ?? format(fromDateKey(startDate), 'EEEE')}`;
    case 'days': {
      const list = names(rule.weekdays, 'short');
      return list.length <= 1 ? `Every ${list[0] ?? ''}`.trim() : `Every ${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
    }
    case 'monthly': {
      const day = fromDateKey(startDate).getDate();
      return day > 28 ? `Every month on the ${ordinal(day)} (or the last day)` : `Every month on the ${ordinal(day)}`;
    }
    case 'interval':
      return rule.intervalDays === 1 ? 'Every day' : `Every ${rule.intervalDays} days`;
  }
}

export const ruleOf = (series: TaskSeries): RepeatRule => ({
  kind: series.kind,
  intervalDays: series.intervalDays,
  weekdays: series.weekdays,
});

export function templateFromDraft(draft: TaskDraft): SeriesTemplate {
  const { title, description, notes, startTime, estimatedMinutes, priority, category } = draft;
  return { title, description, notes, startTime, estimatedMinutes, priority, category };
}

export function seriesDraft(template: SeriesTemplate, rule: RepeatRule, startDate: DateKey): SeriesDraft {
  return { ...template, ...normalizeRule(rule), startDate, endDate: null };
}

/** The draft for a new occurrence of `series` on `date`. Actual time always starts at zero. */
export function occurrenceDraft(series: TaskSeries, date: DateKey, weekStart: DateKey): TaskDraft {
  return {
    title: series.title,
    description: series.description,
    notes: series.notes,
    taskDate: date,
    weekStart,
    startTime: series.startTime,
    estimatedMinutes: series.estimatedMinutes,
    actualMinutes: 0,
    priority: series.priority,
    category: series.category,
  };
}

const TEMPLATE_KEYS: (keyof SeriesTemplate)[] = [
  'title',
  'description',
  'notes',
  'startTime',
  'estimatedMinutes',
  'priority',
  'category',
];

/** The template fields that differ between two drafts (what "this and following" should copy). */
export function changedTemplateFields(before: TaskDraft, after: TaskDraft): Partial<SeriesTemplate> {
  const changed: Partial<SeriesTemplate> = {};
  for (const key of TEMPLATE_KEYS) {
    if (before[key] !== after[key]) (changed as Record<string, unknown>)[key] = after[key];
  }
  return changed;
}
