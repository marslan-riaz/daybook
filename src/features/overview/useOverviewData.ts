import { useEffect, useState } from 'react';
import { getRepositoriesFor } from '@/data';
import { dueReminders, sortByDue, toLocalDateTime } from '@/domain/reminders';
import { dayStats, sortTasks, type DayStats } from '@/domain/tasks';
import { shiftDateKey, todayKey, weekKeys } from '@/domain/time';
import type { CustomReminderType, DateKey, Reminder, Task } from '@/domain/types';
import type { WorkspaceId } from '@/domain/workspaces';
import { listOverdue } from '@/stores/occurrences';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

export interface SpaceSummary {
  id: WorkspaceId;
  label: string;
  today: DayStats;
  overdue: Task[];
  dueReminders: Reminder[];
  reminderTypes: CustomReminderType[];
  runningTimers: Task[];
  upNext: Task[];
  week: { date: DateKey; planned: number; completed: number }[];
  /** Yesterday in this space: its end-of-day note and what got done. */
  yesterday: { date: DateKey; note: string; stats: DayStats; notFinished: string[] };
}

export interface OverviewData {
  today: DateKey;
  days: DateKey[];
  spaces: SpaceSummary[];
}

/**
 * Read-only status of every workspace. Each one is read through its own storage
 * (`getRepositoriesFor`); nothing here writes or generates repeating copies.
 */
export function useOverviewData(): { data: OverviewData | null; error: string | null } {
  const taskVersion = useTaskStore((s) => s.version);
  const reminderVersion = useReminderStore((s) => s.version);
  const available = useWorkspaceStore((s) => s.available);
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const today = todayKey();
      const days = weekKeys(today);
      const yesterdayKey = shiftDateKey(today, -1);
      const nowLocal = toLocalDateTime(new Date());
      const spaces = await Promise.all(
        available.map(async ({ id, label }): Promise<SpaceSummary> => {
          const repos = await getRepositoriesFor(id);
          const [weekTasks, overdue, reminders, reminderTypes, runningTimers, yesterdayTasks, yesterdayNote] = await Promise.all([
            repos.tasks.listInRange(days[0], days[6]),
            listOverdue(repos, today),
            repos.reminders.list(),
            repos.reminderTypes.list(),
            repos.tasks.listRunningTimers(),
            repos.tasks.listByDate(yesterdayKey),
            repos.notes.get(yesterdayKey),
          ]);
          const todayTasks = weekTasks.filter((t) => t.taskDate === today);
          return {
            id,
            label,
            today: dayStats(todayTasks),
            overdue,
            dueReminders: sortByDue(dueReminders(reminders, today, nowLocal)),
            reminderTypes,
            runningTimers,
            upNext: sortTasks(todayTasks.filter((t) => t.status === 'pending'), 'time').slice(0, 3),
            week: days.map((date) => {
              const forDay = weekTasks.filter((t) => t.taskDate === date);
              return { date, planned: forDay.length, completed: forDay.filter((t) => t.status === 'completed').length };
            }),
            yesterday: {
              date: yesterdayKey,
              note: yesterdayNote?.note.trim() ?? '',
              stats: dayStats(yesterdayTasks),
              notFinished: yesterdayTasks.filter((t) => t.status === 'pending').map((t) => t.title),
            },
          };
        }),
      );
      if (cancelled) return;
      setData({ today, days, spaces });
      setError(null);
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [taskVersion, reminderVersion, available]);

  return { data, error };
}
