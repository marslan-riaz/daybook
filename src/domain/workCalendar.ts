import { differenceInCalendarDays } from 'date-fns';
import { isoWeekday, WEEKDAYS } from './recurrence';
import { fromDateKey, shiftDateKey } from './time';
import type { DateKey, TaskRepeatKind } from './types';

/**
 * Working days and leave. Notifications are quiet on days off (weekends by default)
 * and on leave; reminders that fall on such a day alert on the next working day.
 */

export const LEAVE_KINDS = ['annual', 'sick', 'holiday', 'other'] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];

export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = {
  annual: 'Annual leave',
  sick: 'Sick leave',
  holiday: 'Public holiday',
  other: 'Leave',
};

export interface Leave {
  id: string;
  /** Inclusive, local `YYYY-MM-DD`. */
  startDate: DateKey;
  endDate: DateKey;
  kind: LeaveKind;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type LeaveDraft = Pick<Leave, 'startDate' | 'endDate' | 'kind' | 'note'>;

export interface WorkCalendar {
  /** ISO weekdays that are working days, 1 = Monday ... 7 = Sunday. */
  workingDays: number[];
  leaves: Pick<Leave, 'startDate' | 'endDate' | 'kind'>[];
}

/** Monday to Friday. */
export const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];
const MAX_LEAVE_DAYS = 366;

export function parseWorkingDays(value: string | undefined): number[] {
  if (!value) return DEFAULT_WORKING_DAYS;
  const days = [...new Set(value.split(',').map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort();
  return days.length > 0 ? days : DEFAULT_WORKING_DAYS;
}

export const describeWorkingDays = (days: number[]) =>
  days.length === 7
    ? 'Every day'
    : days.join(',') === '1,2,3,4,5'
      ? 'Monday to Friday'
      : days.map((d) => WEEKDAYS.find((w) => w.iso === d)?.short).join(', ');

export function emptyLeaveDraft(date: DateKey): LeaveDraft {
  return { startDate: date, endDate: date, kind: 'annual', note: '' };
}

export function validateLeaveDraft(draft: LeaveDraft): string[] {
  const errors: string[] = [];
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (!valid(draft.startDate) || !valid(draft.endDate)) errors.push('Pick the first and last day of the leave.');
  else if (draft.endDate < draft.startDate) errors.push('The last day must be on or after the first day.');
  else if (leaveLength(draft) > MAX_LEAVE_DAYS) errors.push('A leave can be at most a year long.');
  if (!LEAVE_KINDS.includes(draft.kind)) errors.push('Choose a type of leave.');
  if (draft.note.length > 200) errors.push('Keep the note under 200 characters.');
  return errors;
}

/** Number of calendar days, inclusive. */
export const leaveLength = (leave: Pick<Leave, 'startDate' | 'endDate'>) =>
  differenceInCalendarDays(fromDateKey(leave.endDate), fromDateKey(leave.startDate)) + 1;

/** Working days the leave actually covers (what it "costs"). */
export function leaveWorkingDays(leave: Pick<Leave, 'startDate' | 'endDate'>, workingDays: number[]): number {
  let count = 0;
  for (let d = leave.startDate; d <= leave.endDate; d = shiftDateKey(d, 1)) if (workingDays.includes(isoWeekday(d))) count += 1;
  return count;
}

export function leaveOn<T extends Pick<Leave, 'startDate' | 'endDate'>>(date: DateKey, leaves: T[]): T | undefined {
  return leaves.find((l) => l.startDate <= date && date <= l.endDate);
}

export type DayOff = 'leave' | 'weekend' | null;

/** Why a day is not a working day, or null when it is one. */
export function dayOff(date: DateKey, calendar: WorkCalendar): DayOff {
  if (leaveOn(date, calendar.leaves)) return 'leave';
  if (!calendar.workingDays.includes(isoWeekday(date))) return 'weekend';
  return null;
}

export const isWorkingDay = (date: DateKey, calendar: WorkCalendar) => dayOff(date, calendar) === null;

/** `date` itself if it is a working day, otherwise the next one (or `date` if none within a year). */
export function nextWorkingDay(date: DateKey, calendar: WorkCalendar): DateKey {
  let d = date;
  for (let i = 0; i <= MAX_LEAVE_DAYS + 7; i += 1, d = shiftDateKey(d, 1)) {
    if (isWorkingDay(d, calendar)) return d;
  }
  return date;
}

/** Leaves that end today or later, soonest first; and past ones, most recent first. */
export function splitLeaves<T extends Leave>(leaves: T[], today: DateKey): { current: T[]; past: T[] } {
  const current = leaves.filter((l) => l.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const past = leaves.filter((l) => l.endDate < today).sort((a, b) => b.startDate.localeCompare(a.startDate));
  return { current, past };
}

/**
 * Where a repeating task's occurrence for `date` actually goes, given days off:
 * - every day / every weekday: days off are skipped (null);
 * - every week / selected days: leave is skipped; a weekend day picked on purpose is kept;
 * - every month / every X days: a day off moves to the next working day, so the
 *   occurrence is not lost.
 * Returns `date` itself on a working day.
 */
export function plannedDate(kind: TaskRepeatKind, date: DateKey, calendar: WorkCalendar): DateKey | null {
  const off = dayOff(date, calendar);
  if (off === null) return date;
  switch (kind) {
    case 'daily':
    case 'weekdays':
      return null;
    case 'weekly':
    case 'days':
      return off === 'weekend' ? date : null;
    case 'monthly':
    case 'interval':
      return nextWorkingDay(date, calendar);
  }
}

/** A generated occurrence nobody has edited, timed, completed or moved. */
export const isUntouchedOccurrence = (t: {
  seriesId: string | null;
  status: string;
  actualMinutes: number;
  timerStartedAt: string | null;
  createdAt: string;
  updatedAt: string;
}) => t.seriesId !== null && t.status === 'pending' && t.actualMinutes === 0 && t.timerStartedAt === null && t.updatedAt === t.createdAt;
