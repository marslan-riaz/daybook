import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PriorityChip } from '@/components/PriorityChip';
import { Button } from '@/components/ui/button';
import { dayStats, filterTasks, sortTasks, type TaskFilter, type TaskSort } from '@/domain/tasks';
import { formatDayShort, formatLongDate, formatMinutes, shiftDateKey, todayKey } from '@/domain/time';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';
import { DayOffNote } from '@/components/DayOffNote';
import { EndOfDayNote } from './EndOfDayNote';
import { TaskDetailPanel } from './TaskDetailPanel';
import { TaskRow } from './TaskRow';

const FILTERS: { value: TaskFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
];

const SORTS: { value: TaskSort; label: string }[] = [
  { value: 'time', label: 'Start time' },
  { value: 'priority', label: 'Priority' },
  { value: 'created', label: 'Date added' },
];

export function DailyPage() {
  const { selectedDate, tasks, overdue, selectedTaskId, loading, setDate, moveTask } = useTaskStore();
  const openAddTask = useUiStore((s) => s.openAddTask);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [sort, setSort] = useState<TaskSort>('time');

  const today = todayKey();
  const isToday = selectedDate === today;
  const stats = useMemo(() => dayStats(tasks), [tasks]);
  const visible = useMemo(() => sortTasks(filterTasks(tasks, filter), sort), [tasks, filter, sort]);
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Daily Tasks</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="icon" aria-label="Previous day" onClick={() => void setDate(shiftDateKey(selectedDate, -1))}>
              <ChevronLeft size={14} aria-hidden="true" />
            </Button>
            <span className="font-medium">{formatLongDate(selectedDate)}</span>
            <Button size="icon" aria-label="Next day" onClick={() => void setDate(shiftDateKey(selectedDate, 1))}>
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
            {isToday ? (
              <span className="inline-flex h-[22px] items-center rounded-full bg-soft px-2 text-xs font-medium text-atext">
                Today
              </span>
            ) : (
              <Button size="sm" onClick={() => void setDate(today)}>
                Go to today
              </Button>
            )}
            <DayOffNote date={selectedDate} />
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-7">
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted">Estimated</span>
            <span className="font-display text-xl font-semibold">{formatMinutes(stats.estimatedMinutes)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted">Actual</span>
            <span className="font-display text-xl font-semibold">{formatMinutes(stats.actualMinutes)}</span>
          </div>
          <div className="flex min-w-[180px] flex-col gap-1.5">
            <span className="text-xs font-medium text-muted">
              {stats.completed} of {stats.total} completed
            </span>
            <div
              role="progressbar"
              aria-label="Tasks completed"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={stats.percent}
              className="h-2 overflow-hidden rounded-full bg-soft"
            >
              <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${stats.percent}%` }} />
            </div>
          </div>
          <Button variant="primary" onClick={() => openAddTask(selectedDate)}>
            <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
            Add task
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {FILTERS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={
                  filter === value
                    ? 'h-[30px] cursor-pointer rounded-full border border-accent bg-soft px-3 text-[13px] font-semibold text-atext'
                    : 'h-[30px] cursor-pointer rounded-full border border-line bg-panel px-3 text-[13px] font-medium text-text hover:bg-raised'
                }
              >
                {label}
              </button>
            ))}
            <div className="flex-1" />
            <label className="flex items-center gap-2 text-[13px] text-muted">
              Sort by
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as TaskSort)}
                className="h-[30px] rounded-[9px] border border-line bg-panel px-2 text-[13px] font-medium text-text"
              >
                {SORTS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isToday && overdue.length > 0 ? (
            <section aria-label="Overdue tasks" className="overflow-hidden rounded-[14px] border border-urg bg-panel shadow-card">
              <div className="bg-urg-bg px-4 py-2.5 text-xs font-semibold text-urg">
                Overdue · {overdue.length} {overdue.length === 1 ? 'task' : 'tasks'} from earlier days
              </div>
              <ul className="m-0 list-none p-0">
                {overdue.map((task) => (
                  <li key={task.id} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                    <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
                      <span className="truncate font-medium">{task.title}</span>
                      <span className="text-xs text-muted">
                        {task.taskDate ? `From ${formatDayShort(task.taskDate)}` : ''}
                        {task.estimatedMinutes > 0 ? ` · ${formatMinutes(task.estimatedMinutes)} estimated` : ''}
                      </span>
                    </div>
                    <PriorityChip priority={task.priority} />
                    <Button size="sm" onClick={() => void moveTask(task, today)}>
                      Move to today
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-label="Tasks" className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-card">
            {visible.length > 0 ? (
              <ul className="m-0 list-none border-b border-line p-0">
                {visible.map((task) => (
                  <TaskRow key={task.id} task={task} selected={task.id === selectedTaskId} />
                ))}
              </ul>
            ) : (
              <p className="m-0 border-b border-line px-4 py-6 text-muted">
                {loading
                  ? 'Loading…'
                  : tasks.length === 0
                    ? 'No tasks for this day yet.'
                    : `No ${filter} tasks.`}
              </p>
            )}
            <button
              type="button"
              onClick={() => openAddTask(selectedDate)}
              className="flex w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-4 py-3.5 text-left text-muted hover:text-atext"
            >
              <Plus size={16} aria-hidden="true" />
              Add a task for {isToday ? 'today' : 'this day'}
            </button>
          </section>

          <EndOfDayNote date={selectedDate} onSaved={() => useTaskStore.setState((s) => ({ version: s.version + 1 }))} />
        </div>

        {selectedTask ? <TaskDetailPanel task={selectedTask} /> : null}
      </div>
    </div>
  );
}
