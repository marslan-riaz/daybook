import { formatDayMonth, formatDayShort } from './time';
import type { DateKey, Reminder, Task } from './types';

/**
 * Quick Import: turns a pasted plain-text plan into weekly tasks and follow-up
 * reminders, and flags lines that would create duplicates.
 *
 *   1. Migrate the billing service 100% - 24 hours   -> task, 24h estimate
 *   2. Payment gateway for the permit service (8)      -> task, 8h estimate
 *   4. Configuration testing ()                  -> task, no estimate
 *   Followups                                    -> heading: lines below become reminders
 *   1. Design review sign-off                      -> reminder
 */

export type ImportKind = 'task' | 'reminder';

export interface ImportItem {
  /** 1-based line number in the pasted text. */
  line: number;
  kind: ImportKind;
  title: string;
  /** 0 when the line had no estimate or empty brackets. */
  estimatedMinutes: number;
}

export interface ImportParseResult {
  items: ImportItem[];
  /** Non-empty lines that were not recognised (for example unnumbered text above the Followups heading). */
  ignored: { line: number; text: string }[];
}

const MAX_ESTIMATE_MINUTES = 7 * 24 * 60;

const LIST_MARKER = /^\s*(?:\d+\s*[.)]|[-*•])\s+/;

/** Double quotes only: apostrophes (Sam's, don’t) are part of normal titles. */
const QUOTES = `"“”«»`;
const LEADING_QUOTES = new RegExp(`^(\\s*)[${QUOTES}]+`);
const TRAILING_QUOTES = new RegExp(`[${QUOTES}]+(\\s*)$`);

/**
 * Cleans a pasted line: drops invisible characters (zero-width spaces, BOM), turns
 * non-breaking spaces into spaces, and removes quotes that only wrap the text, as when
 * a plan is copied out of a spreadsheet cell or a quoted message. A quote with a
 * partner inside the line (`Fix "Login" page`) is kept.
 */
export function cleanLine(raw: string): string {
  let line = raw.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[\u00A0\u202F]/g, ' ');
  const count = (text: string) => [...text].filter((c) => QUOTES.includes(c)).length;
  // A leading quote goes when its partner is missing, or when the partner is the last character (fully wrapped).
  if (LEADING_QUOTES.test(line) && (count(line) % 2 === 1 || TRAILING_QUOTES.test(line))) {
    line = line.replace(LEADING_QUOTES, '$1');
  }
  if (TRAILING_QUOTES.test(line) && count(line) % 2 === 1) line = line.replace(TRAILING_QUOTES, '$1');
  return line;
}
const FOLLOWUPS_HEADING = /^\s*#*\s*follow[\s-]*ups?\s*:?\s*$/i;
const TASKS_HEADING = /^\s*#*\s*(?:weekly\s+)?tasks?\s*:?\s*$/i;

const UNIT = '(h|hrs?|hours?|m|mins?|minutes?)';
/** `(8)`, `(1.5h)`, `(30 min)`, `()` at the end of the line. */
const BRACKET_ESTIMATE = new RegExp(`\\(\\s*(\\d+(?:[.,]\\d+)?)?\\s*${UNIT}?\\s*\\)\\s*$`, 'i');
/** ` - 24 hours`, ` – 2h` at the end of the line. A unit is required. */
const DASH_ESTIMATE = new RegExp(`\\s[-–—]\\s*(\\d+(?:[.,]\\d+)?)\\s*${UNIT}\\s*$`, 'i');

function toMinutes(amount: string | undefined, unit: string | undefined): number {
  if (!amount) return 0;
  const value = Number(amount.replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) return 0;
  const minutes = unit && unit.toLowerCase().startsWith('m') ? value : value * 60;
  const rounded = Math.round(minutes);
  return rounded > MAX_ESTIMATE_MINUTES ? 0 : rounded;
}

/** Splits a trailing estimate off a title. */
export function extractEstimate(text: string): { title: string; estimatedMinutes: number } {
  for (const pattern of [BRACKET_ESTIMATE, DASH_ESTIMATE]) {
    const match = pattern.exec(text);
    if (match) {
      return { title: text.slice(0, match.index).trim(), estimatedMinutes: toMinutes(match[1], match[2]) };
    }
  }
  return { title: text.trim(), estimatedMinutes: 0 };
}

export function parseQuickImport(text: string): ImportParseResult {
  const items: ImportItem[] = [];
  const ignored: ImportParseResult['ignored'] = [];
  let section: ImportKind = 'task';

  text.split(/\r?\n/).forEach((original, index) => {
    const raw = cleanLine(original);
    const line = index + 1;
    if (!raw.trim()) return;
    if (FOLLOWUPS_HEADING.test(raw)) {
      section = 'reminder';
      return;
    }
    if (TASKS_HEADING.test(raw)) {
      section = 'task';
      return;
    }
    const isListItem = LIST_MARKER.test(raw);
    // Above the Followups heading only numbered (or bulleted) lines are tasks.
    if (section === 'task' && !isListItem) {
      ignored.push({ line, text: raw.trim() });
      return;
    }
    const body = raw.replace(LIST_MARKER, '');
    const { title, estimatedMinutes } =
      section === 'task' ? extractEstimate(body) : { title: body.trim(), estimatedMinutes: 0 };
    if (!title) {
      ignored.push({ line, text: raw.trim() });
      return;
    }
    items.push({ line, kind: section, title, estimatedMinutes });
  });

  return { items, ignored };
}

/** Lower case, no punctuation, single spaces: "Support tickets!!" and "support  Tickets" match. */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const shortDate = (key: DateKey) => formatDayShort(key);

function taskReason(task: Task): string {
  const state = task.status === 'completed' ? 'completed task' : 'task';
  if (task.taskDate) return `Already a ${state} on ${shortDate(task.taskDate)}`;
  return `Already a ${state} in Unscheduled (week of ${formatDayMonth(task.weekStart)})`;
}

/**
 * For each item, the reason it is a duplicate, or null. An item is a duplicate when
 * its normalised title matches an existing task, an open reminder, or an earlier
 * line in the same paste.
 */
export function findDuplicates(
  items: ImportItem[],
  existing: { tasks: Task[]; reminders: Reminder[] },
): (string | null)[] {
  const known = new Map<string, string>();
  for (const task of existing.tasks) {
    const key = normalizeTitle(task.title);
    if (key && !known.has(key)) known.set(key, taskReason(task));
  }
  for (const reminder of existing.reminders) {
    const key = normalizeTitle(reminder.title);
    if (key && !known.has(key)) known.set(key, 'Already a reminder');
  }

  const seen = new Map<string, number>();
  return items.map((item) => {
    const key = normalizeTitle(item.title);
    const existingReason = known.get(key);
    if (existingReason) return existingReason;
    const earlier = seen.get(key);
    if (earlier !== undefined) return `Repeated in the pasted text (line ${earlier})`;
    seen.set(key, item.line);
    return null;
  });
}
