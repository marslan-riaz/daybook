import { BellPlus, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PageError, PageHeader, PageShell, TextLink } from '@/components/ui/page';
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
    <PageShell className="max-w-none">
      <PageHeader
        eyebrow={
          <>
            <span className="font-mono tabular-nums">
              {formatDayMonth(days[0])} – {formatDate(days[6])}
            </span>
            {isThisWeek ? <span className="font-medium text-signal-ink">This week</span> : null}
          </>
        }
        title="Weekly Tasks"
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" aria-label="Previous week" onClick={() => setWeekStart(shiftDateKey(weekStart, -7))}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <TextLink disabled={isThisWeek} onClick={() => setWeekStart(thisWeek)}>
                Go to this week
              </TextLink>
              <Button size="icon" variant="ghost" aria-label="Next week" onClick={() => setWeekStart(shiftDateKey(weekStart, 7))}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </div>
            <Button onClick={() => openAddReminder(reminderDate)}>
              <BellPlus size={15} aria-hidden="true" />
              Add weekly reminder
            </Button>
            <Button variant="primary" onClick={() => openAddTask(null, weekStart)}>
              <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
              Add task
            </Button>
          </>
        }
      />

      <dl aria-label="This week at a glance" className="m-0 grid max-w-[720px] grid-cols-3 border-y border-line py-4">
        <div className="flex flex-col gap-1 pr-4">
          <dt className="text-[13px] text-muted">Planned</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">{formatMinutes(stats.estimatedMinutes)}</dd>
        </div>
        <div className="flex flex-col gap-1 border-l border-line px-4">
          <dt className="text-[13px] text-muted">On a day</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">{formatMinutes(scheduledMinutes)}</dd>
        </div>
        <div className="flex flex-col gap-1 border-l border-line px-4">
          <dt className="text-[13px] text-muted">Done</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">
            {stats.completed}
            <span className="text-[15px] font-normal text-muted"> of {stats.total}</span>
          </dd>
        </div>
      </dl>

      {error ? <PageError>Could not load this week: {error}</PageError> : null}

      <div className="flex items-start gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {loaded ? (
            <WeekBoard
              weekStart={weekStart}
              days={days}
              tasks={tasks}
              unscheduledFooter={
                <div className="mt-3 flex flex-col">
                  <div className="flex min-h-[30px] items-center justify-between gap-2 px-1.5">
                    <span className="flex items-baseline gap-2 text-[13px] font-semibold">
                      Reminders this week
                      {reminders.length > 0 ? (
                        <span className="font-mono font-normal text-muted tabular-nums">{reminders.length}</span>
                      ) : null}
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
                  <div className="overflow-hidden rounded-[8px] bg-panel shadow-card [&_li:last-child]:border-b-0">
                    <ReminderList reminders={reminders} empty="No reminders due this week." limit={4} />
                  </div>
                </div>
              }
            />
          ) : (
            <p className="m-0 text-muted">Loading…</p>
          )}
          <p className="m-0 text-[13px] text-muted">
            Drag tasks between days or back to Unscheduled, and up or down to reorder. Click a task to edit it.
          </p>
        </div>
        {selectedTask ? (
          <div className="w-[380px] shrink-0">
            <TaskDetailPanel task={selectedTask} />
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
