import { workspaceOf, type Repositories } from '@/data';
import type { WorkspaceId } from '@/domain/workspaces';
import { occurrenceDraft, occurrencesBetween } from '@/domain/recurrence';
import { shiftDateKey, todayKey, weekStartOf } from '@/domain/time';
import type { DateKey, Task } from '@/domain/types';
import { isUntouchedOccurrence, plannedDate, type WorkCalendar } from '@/domain/workCalendar';
import { isHosted } from '@/platform/runtime';
import { useLeaveStore } from './leaveStore';
import { useSettingsStore } from './settingsStore';

/** Never generate more than this many days in one call. */
const MAX_RANGE_DAYS = 62;

/** Copies created at the same time: one by one on the Mac, several at once over a network. */
const CREATE_AT_ONCE = isHosted ? 8 : 1;

/** Series/range/calendar combinations already handled in this session, to skip repeat work. */
const handled = new Set<string>();

/** Working days and leave as currently loaded. */
export function currentWorkCalendar(): WorkCalendar {
  return { workingDays: useSettingsStore.getState().workingDays, leaves: useLeaveStore.getState().leaves };
}

/**
 * Working days and leave of `workspace`, or null while they are not loaded for it (e.g. during
 * a switch, when another workspace's values are still in the stores). Without a workspace
 * (storage made outside `getRepositoriesFor`, as in tests) the current values are used.
 */
export function workCalendarFor(workspace: WorkspaceId | undefined): WorkCalendar | null {
  if (workspace === undefined) return currentWorkCalendar();
  const settings = useSettingsStore.getState();
  const leaves = useLeaveStore.getState();
  if (!settings.loaded || !leaves.loaded || settings.workspace !== workspace || leaves.workspace !== workspace) return null;
  return currentWorkCalendar();
}

const signature = (calendar: WorkCalendar) =>
  `${calendar.workingDays.join('')}:${calendar.leaves.map((l) => `${l.startDate}~${l.endDate}`).join(',')}`;

/**
 * Creates the missing occurrences of every series for `[from, to]`, placed according to
 * the working days and leave (see `plannedDate`), and removes generated occurrences that
 * nobody touched and that no longer belong where they are (e.g. after adding leave).
 *
 * Dates before today are never generated or changed: a series does not back-fill days
 * that have passed. Safe to call repeatedly; storage rejects a second copy of any
 * occurrence. Returns how many tasks were created or removed.
 *
 * Without an explicit `calendar`, it uses the working days and leave of the workspace `repos`
 * belongs to, and does nothing while those are not loaded (another workspace's calendar would
 * put copies on the wrong days). The next call, once loaded, catches up.
 */
export async function ensureOccurrences(
  repos: Repositories,
  from: DateKey,
  to: DateKey,
  explicitCalendar?: WorkCalendar,
): Promise<number> {
  const calendar = explicitCalendar ?? workCalendarFor(workspaceOf(repos));
  if (!calendar) return 0;
  const today = todayKey();
  const start = from < today ? today : from;
  const limit = shiftDateKey(start, MAX_RANGE_DAYS);
  const end = to > limit ? limit : to;
  if (start > end) return 0;
  const calendarKey = signature(calendar);

  let changed = 0;
  for (const series of await repos.series.list()) {
    const key = `${series.id}@${series.updatedAt}|${start}|${end}|${calendarKey}`;
    if (handled.has(key)) continue;

    // Tidy: untouched occurrences that should now be elsewhere (or nowhere) are regenerated.
    // This covers every future copy, also ones made earlier beyond this range.
    const existing = await repos.tasks.listSeriesOccurrences(series.id, start);
    for (const task of existing) {
      if (!task.occurrenceDate || !isUntouchedOccurrence(task)) continue;
      if (plannedDate(series.kind, task.occurrenceDate, calendar) === task.taskDate) continue;
      if (await repos.tasks.discardGenerated(task.id)) changed += 1;
    }

    // Copies that are there already need no request (a deleted one is still refused by storage).
    const present = new Set((await repos.tasks.listSeriesOccurrences(series.id, start)).map((t) => t.occurrenceDate));
    const missing = [...occurrencesBetween(series, start, end)].filter((date) => !present.has(date));
    for (let i = 0; i < missing.length; i += CREATE_AT_ONCE) {
      const made = await Promise.all(
        missing.slice(i, i + CREATE_AT_ONCE).map((date) => {
          const target = plannedDate(series.kind, date, calendar);
          return target && repos.tasks.createOccurrence(occurrenceDraft(series, target, weekStartOf(target)), series.id, date);
        }),
      );
      changed += made.filter(Boolean).length;
    }
    handled.add(key);
  }
  return changed;
}

/**
 * Moving a repeating task onto a day that already has a copy of the same series would
 * show it twice (e.g. "Move to today" on yesterday's missed copy of a daily task). The two
 * are merged instead: a copy nobody worked on (see `isUntouchedOccurrence`, plus no
 * attachments) gives way to the other. If both hold work, both stay so nothing is lost.
 *
 * Call before the move. `task` itself is only removed when `canDrop` (the change is a pure
 * move, so no edit is lost). Returns 'merged' when it was removed (the move is done), or
 * 'move' when the caller should go on and move it.
 */
export async function mergeOnMove(
  repos: Repositories,
  task: Task,
  date: DateKey | null,
  canDrop = true,
): Promise<'merged' | 'move'> {
  if (!task.seriesId || date === null || task.taskDate === date) return 'move';
  const others = (await repos.tasks.listByDate(date)).filter((t) => t.seriesId === task.seriesId && t.id !== task.id);
  if (others.length === 0) return 'move';

  const untouched = async (t: Task) =>
    isUntouchedOccurrence(t) && (await repos.attachments.listForTask(t.id)).length === 0;

  if (canDrop && (await untouched(task))) {
    await repos.tasks.remove(task.id);
    return 'merged';
  }
  for (const other of others) if (await untouched(other)) await repos.tasks.remove(other.id);
  return 'move';
}

/**
 * Overdue tasks as shown to the user. A repeating task that was missed is replaced by its
 * next copy, so missed copies nobody worked on (untouched, no attachments) do not pile up:
 * they are hidden when the series has a copy today or later, and otherwise only the latest
 * one is kept. Copies with work in them (time, edits, images) always show.
 */
export async function listOverdue(repos: Repositories, today: DateKey): Promise<Task[]> {
  const overdue = await repos.tasks.listOverdue(today);
  const latestMissed = new Map<string, Task>();
  const hidden = new Set<string>();
  for (const task of overdue) {
    if (!task.seriesId || !isUntouchedOccurrence(task)) continue;
    if ((await repos.attachments.listForTask(task.id)).length > 0) continue;
    hidden.add(task.id);
    const latest = latestMissed.get(task.seriesId);
    if (!latest || (task.taskDate ?? '') > (latest.taskDate ?? '')) latestMissed.set(task.seriesId, task);
  }
  for (const [seriesId, task] of latestMissed) {
    const upcoming = (await repos.tasks.listSeriesOccurrences(seriesId, today)).some(
      (t) => t.taskDate !== null && t.taskDate >= today,
    );
    if (!upcoming) hidden.delete(task.id);
  }
  return overdue.filter((t) => !hidden.has(t.id));
}
