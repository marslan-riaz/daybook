import { BellPlus, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { remindersForWeek } from '@/domain/reminders';
import { dayStats } from '@/domain/tasks';
import { formatDate, formatDayMonth, formatMinutes, shiftDateKey, todayKey, weekKeys, weekStartOf } from '@/domain/time';
import { TaskDetailPanel } from '@/features/daily/TaskDetailPanel';
import { ReminderList } from '@/features/reminders/ReminderList';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';
import { WeekBoard } from './WeekBoard';
import { useWeekData } from './useWeekData';

export function WeeklyPage() {
  const thisWeek = weekStartOf(todayKey());
  const [weekStart, setWeekStart] = useState(thisWeek);
  const days = useMemo(() => weekKeys(weekStart), [weekStart]);
  const { tasks, loaded, error } = useWeekData(weekStart);
  const allReminders = useReminderStore((s) => s.reminders);
  const loadReminders = useReminderStore((s) => s.load);
  const selectedTaskId = useTaskStore((s) => s.selectedTaskId);
  const select = useTaskStore((s) => s.select);
  const openAddTask = useUiStore((s) => s.openAddTask);
  const openAddReminder = useUiStore((s) => s.openAddReminder);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  // A selection made on another screen should not open a panel here.
  useEffect(() => () => select(null), [select]);

  const reminders = useMemo(() => remindersForWeek(allReminders, weekStart), [allReminders, weekStart]);
  const stats = useMemo(() => dayStats(tasks), [tasks]);
  const scheduledMinutes = tasks.filter((t) => t.taskDate !== null).reduce((sum, t) => sum + t.estimatedMinutes, 0);
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? null;
  const isThisWeek = weekStart === thisWeek;
  const reminderDate = isThisWeek ? todayKey() : weekStart;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Weekly Tasks</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="icon" aria-label="Previous week" onClick={() => setWeekStart(shiftDateKey(weekStart, -7))}>
              <ChevronLeft size={14} aria-hidden="true" />
            </Button>
            <span className="font-medium">
              {formatDayMonth(days[0])} – {formatDate(days[6])}
            </span>
            <Button size="icon" aria-label="Next week" onClick={() => setWeekStart(shiftDateKey(weekStart, 7))}>
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
            {isThisWeek ? (
              <span className="inline-flex h-[22px] items-center rounded-full bg-soft px-2 text-xs font-medium text-atext">
                This week
              </span>
            ) : (
              <Button size="sm" onClick={() => setWeekStart(thisWeek)}>
                Go to this week
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-7">
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted">Planned</span>
            <span className="font-display text-xl font-semibold">{formatMinutes(stats.estimatedMinutes)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted">On a day</span>
            <span className="font-display text-xl font-semibold">{formatMinutes(scheduledMinutes)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted">Done</span>
            <span className="font-display text-xl font-semibold">
              {stats.completed} / {stats.total}
            </span>
          </div>
          <Button onClick={() => openAddReminder(reminderDate)}>
            <BellPlus size={15} aria-hidden="true" />
            Add weekly reminder
          </Button>
          <Button variant="primary" onClick={() => openAddTask(null, weekStart)}>
            <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
            Add task
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="m-0 rounded-lg bg-urg-bg px-3 py-2 text-urg">
          Could not load this week: {error}
        </p>
      ) : null}

      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1">
          {loaded ? (
            <WeekBoard
              weekStart={weekStart}
              days={days}
              tasks={tasks}
              unscheduledFooter={
                <div className="mt-1 flex flex-col overflow-hidden rounded-[10px] border border-line bg-panel">
                  <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
                    <span className="text-xs font-semibold">
                      Reminders this week{reminders.length > 0 ? <span className="ml-1.5 font-normal text-muted">{reminders.length}</span> : null}
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      aria-label="Add weekly reminder"
                      onClick={() => openAddReminder(reminderDate)}
                    >
                      <Plus size={13} aria-hidden="true" />
                    </Button>
                  </div>
                  <ReminderList reminders={reminders} empty="No reminders due this week." limit={4} />
                </div>
              }
            />
          ) : (
            <p className="m-0 text-muted">Loading…</p>
          )}
          <p className="mt-1 mb-0 text-xs text-muted">
            Drag tasks between days or back to Unscheduled, and up or down to reorder. Click a task to edit it.
          </p>
        </div>
        {selectedTask ? (
          <div className="w-[380px] shrink-0">
            <TaskDetailPanel task={selectedTask} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
