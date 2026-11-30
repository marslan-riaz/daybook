import { addDays, format, parseISO, startOfWeek } from 'date-fns';
import { displayPrefs, type WeekStartsOn } from './display';
import type { DateKey } from './types';

export const toDateKey = (date: Date): DateKey => format(date, 'yyyy-MM-dd');
export const todayKey = (): DateKey => toDateKey(new Date());
export const fromDateKey = (key: DateKey): Date => parseISO(key);
export const shiftDateKey = (key: DateKey, days: number): DateKey =>
  toDateKey(addDays(fromDateKey(key), days));

/** First day of the week containing `key`. Defaults to the week start chosen in Settings. */
export const weekStartOf = (key: DateKey, weekStartsOn: WeekStartsOn = displayPrefs().weekStartsOn): DateKey =>
  toDateKey(startOfWeek(fromDateKey(key), { weekStartsOn }));

/** The seven date keys of the week containing `key`. `weekStartsOn`: 0 = Sunday, 1 = Monday. */
export function weekKeys(key: DateKey, weekStartsOn: WeekStartsOn = displayPrefs().weekStartsOn): DateKey[] {
  const start = startOfWeek(fromDateKey(key), { weekStartsOn });
  return Array.from({ length: 7 }, (_, i) => toDateKey(addDays(start, i)));
}

/** 85 -> "1h 25m", 30 -> "30m", 120 -> "2h", 0 -> "0m". */
export function formatMinutes(total: number): string {
  const minutes = Math.max(0, Math.round(total));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Whole seconds between an ISO start time and `now`, never negative. */
export function elapsedSeconds(startIso: string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(startIso).getTime()) / 1000));
}

/** 2538 -> "00:42:18". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/**
 * "14:30" -> "2:30 PM" (12-hour) or "14:30" (24-hour, per Settings).
 * Returns the input unchanged if it is not HH:mm.
 */
export function formatStartTime(time: string | null, timeFormat = displayPrefs().timeFormat): string {
  if (!time) return '';
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const hours = Number(match[1]);
  if (timeFormat === '24h') return `${String(hours).padStart(2, '0')}:${match[2]}`;
  const suffix = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 === 0 ? 12 : hours % 12}:${match[2]} ${suffix}`;
}

const asDate = (value: DateKey | Date) => (typeof value === 'string' ? fromDateKey(value) : value);

/** "Wed 11 Nov" · "Wed, Nov 11" · "Wed 2026-11-11", per the date order in Settings. */
export function formatDayShort(value: DateKey | Date, order = displayPrefs().dateOrder): string {
  const d = asDate(value);
  if (order === 'mdy') return format(d, 'EEE, MMM d');
  if (order === 'iso') return format(d, 'EEE yyyy-MM-dd');
  return format(d, 'EEE d MMM');
}

/** "11 Nov" · "Nov 11" · "11-11" (no weekday, no year). */
export function formatDayMonth(value: DateKey | Date, order = displayPrefs().dateOrder): string {
  const d = asDate(value);
  if (order === 'mdy') return format(d, 'MMM d');
  if (order === 'iso') return format(d, 'MM-dd');
  return format(d, 'd MMM');
}

/** "11 Nov 2026" · "Nov 11, 2026" · "2026-11-11". */
export function formatDate(value: DateKey | Date, order = displayPrefs().dateOrder): string {
  const d = asDate(value);
  if (order === 'mdy') return format(d, 'MMM d, yyyy');
  if (order === 'iso') return format(d, 'yyyy-MM-dd');
  return format(d, 'd MMM yyyy');
}

/** "Wednesday, 11 November 2026" · "Wednesday, November 11, 2026" · "Wednesday, 2026-11-11". */
export function formatLongDate(value: DateKey | Date, order = displayPrefs().dateOrder): string {
  const d = asDate(value);
  if (order === 'mdy') return format(d, 'EEEE, MMMM d, yyyy');
  if (order === 'iso') return format(d, 'EEEE, yyyy-MM-dd');
  return format(d, 'EEEE, d MMMM yyyy');
}

/** A short day plus a clock time, e.g. "Wed 11 Nov, 2:30 PM". */
export function formatDayTime(value: Date): string {
  return `${formatDayShort(value)}, ${formatStartTime(format(value, 'HH:mm'))}`;
}
