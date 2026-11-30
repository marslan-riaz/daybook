/**
 * Display preferences chosen in Settings: 12/24-hour time, date order and the first
 * day of the week. Formatting helpers in time.ts read them, so a change applies to
 * every screen. This is configuration, not storage: the settings store loads the
 * values and calls `setDisplayPrefs`.
 */

export type TimeFormat = '12h' | '24h';
/** `dmy`: 11 Nov 2026 · `mdy`: Nov 11, 2026 · `iso`: 2026-11-11 */
export type DateOrder = 'dmy' | 'mdy' | 'iso';
/** 0 = Sunday, 1 = Monday. */
export type WeekStartsOn = 0 | 1;

export interface DisplayPrefs {
  timeFormat: TimeFormat;
  dateOrder: DateOrder;
  weekStartsOn: WeekStartsOn;
}

export const DEFAULT_DISPLAY_PREFS: DisplayPrefs = { timeFormat: '12h', dateOrder: 'dmy', weekStartsOn: 1 };

let current: DisplayPrefs = { ...DEFAULT_DISPLAY_PREFS };

export const displayPrefs = (): DisplayPrefs => current;

export function setDisplayPrefs(prefs: Partial<DisplayPrefs>): void {
  current = { ...current, ...prefs };
}

export const isTimeFormat = (v: unknown): v is TimeFormat => v === '12h' || v === '24h';
export const isDateOrder = (v: unknown): v is DateOrder => v === 'dmy' || v === 'mdy' || v === 'iso';
export const isWeekStartsOn = (v: unknown): v is WeekStartsOn => v === 0 || v === 1;
