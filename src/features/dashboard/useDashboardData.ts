import { useEffect, useState } from 'react';
import { getRepositories } from '@/data';
import { dayStats, sortTasks, type DayStats } from '@/domain/tasks';
import { shiftDateKey, todayKey, weekKeys } from '@/domain/time';
import type { DateKey, Task } from '@/domain/types';
import { ensureOccurrences, listOverdue } from '@/stores/occurrences';
import { useTaskStore } from '@/stores/taskStore';

export interface DashboardData {
  today: DateKey;
  todayStats: DayStats;
  overdueCount: number;
  upNext: Task[];
  week: { date: DateKey; planned: number; completed: number }[];
  yesterday: {
    date: DateKey;
    note: string;
    stats: DayStats;
    completedTitles: string[];
    carriedOverTitles: string[];
  };
}

/** Everything the Dashboard shows, reloaded whenever tasks or notes change. */
export function useDashboardData(): { data: DashboardData | null; error: string | null } {
  const version = useTaskStore((s) => s.version);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const today = todayKey();
      const yesterdayKey = shiftDateKey(today, -1);
      const days = weekKeys(today);
      const repos = await getRepositories();
      const { tasks, notes } = repos;
      await ensureOccurrences(repos, today, days[6]);
      const [weekTasks, overdue, yesterdayTasks, yesterdayNote] = await Promise.all([
        tasks.listInRange(days[0], days[6]),
        listOverdue(repos, today),
        tasks.listByDate(yesterdayKey),
        notes.get(yesterdayKey),
      ]);
      if (cancelled) return;
      const todayTasks = weekTasks.filter((t) => t.taskDate === today);
      setData({
        today,
        todayStats: dayStats(todayTasks),
        overdueCount: overdue.length,
        upNext: sortTasks(todayTasks.filter((t) => t.status === 'pending'), 'time').slice(0, 4),
        week: days.map((date) => {
          const forDay = weekTasks.filter((t) => t.taskDate === date);
          return { date, planned: forDay.length, completed: forDay.filter((t) => t.status === 'completed').length };
        }),
        yesterday: {
          date: yesterdayKey,
          note: yesterdayNote?.note.trim() ?? '',
          stats: dayStats(yesterdayTasks),
          completedTitles: yesterdayTasks.filter((t) => t.status === 'completed').map((t) => t.title),
          carriedOverTitles: yesterdayTasks.filter((t) => t.status === 'pending').map((t) => t.title),
        },
      });
      setError(null);
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [version]);

  return { data, error };
}
