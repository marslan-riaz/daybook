import { useEffect, useState } from 'react';
import { getRepositories } from '@/data';
import { todayKey, weekKeys, weekStartOf } from '@/domain/time';
import type { DateKey, Task } from '@/domain/types';
import { ensureOccurrences } from '@/stores/occurrences';
import { useTaskStore } from '@/stores/taskStore';

/**
 * All tasks for the week starting `weekStart`: dated ones plus Unscheduled. In the
 * current week, unfinished Unscheduled tasks from earlier weeks carry forward.
 * Reloads whenever the task store changes.
 */
export function useWeekData(weekStart: DateKey): { tasks: Task[]; loaded: boolean; error: string | null } {
  const version = useTaskStore((s) => s.version);
  const [state, setState] = useState<{ key: string; tasks: Task[]; error: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const days = weekKeys(weekStart);
    const isCurrentWeek = weekStart === weekStartOf(todayKey());
    (async () => {
      try {
        const repos = await getRepositories();
        const { tasks } = repos;
        // Repeating tasks appear on the board from today onward.
        await ensureOccurrences(repos, days[0], days[6]);
        const [dated, unscheduled] = await Promise.all([
          tasks.listInRange(days[0], days[6]),
          tasks.listUnscheduled(weekStart, isCurrentWeek),
        ]);
        if (!cancelled) setState({ key: weekStart, tasks: [...unscheduled, ...dated], error: null });
      } catch (error) {
        if (!cancelled) setState({ key: weekStart, tasks: [], error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [weekStart, version]);

  const current = state?.key === weekStart ? state : null;
  return { tasks: current?.tasks ?? [], loaded: current !== null, error: current?.error ?? null };
}
