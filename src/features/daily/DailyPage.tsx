import { ArrowRightLeft, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PriorityChip } from '@/components/PriorityChip';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell, SectionHead, Segmented, TextLink, ruledList } from '@/components/ui/page';
import { dayStats, filterTasks, sortTasks, type TaskFilter, type TaskSort } from '@/domain/tasks';
import { formatDayMonth, formatDayShort, formatLongDate, formatMinutes, shiftDateKey, todayKey } from '@/domain/time';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';
import { useOtherWorkspaces } from '@/stores/workspaceStore';
import { workspaceInfo, type WorkspaceId } from '@/domain/workspaces';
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

function dayTitle(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === shiftDateKey(today, -1)) return 'Yesterday';
  if (date === shiftDateKey(today, 1)) return 'Tomorrow';
  return formatDayShort(date);
}

export function DailyPage() {
  const { selectedDate, tasks, overdue, selectedTaskId, loading, setDate, moveTask, moveManyToWorkspace } = useTaskStore();
  const targets = useOtherWorkspaces();
  // Tick several tasks with the circles, then move them to another space in one go.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [moveNote, setMoveNote] = useState<string | null>(null);
  const openAddTask = useUiStore((s) => s.openAddTask);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [sort, setSort] = useState<TaskSort>('time');

  const today = todayKey();
  const isToday = selectedDate === today;
  const stats = useMemo(() => dayStats(tasks), [tasks]);
  const visible = useMemo(() => sortTasks(filterTasks(tasks, filter), sort), [tasks, filter, sort]);
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? null;
  const pickedVisible = visible.filter((t) => picked.has(t.id));

  const stopPicking = () => setPicked(new Set());
  const togglePick = (taskId: string) => {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };
  const moveTicked = async (target: WorkspaceId) => {
    const ids = pickedVisible.map((t) => t.id);
    setMoving(true);
    const { moved } = await moveManyToWorkspace(ids, target);
    setMoving(false);
    stopPicking();
    if (moved > 0) setMoveNote(`Moved ${moved} ${moved === 1 ? 'task' : 'tasks'} to ${workspaceInfo(target).label}.`);
  };

  // A different day or filter starts a fresh selection.
  useEffect(() => setPicked(new Set()), [selectedDate, filter]);
  useEffect(() => {
    if (!moveNote) return;
    const timer = window.setTimeout(() => setMoveNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [moveNote]);
  const hoursShare =
    stats.estimatedMinutes === 0 ? 0 : Math.min(100, (stats.actualMinutes / stats.estimatedMinutes) * 100);

  return (
    <PageShell>
      <PageHeader
        eyebrow={
          <>
            {formatLongDate(selectedDate)}
            <DayOffNote date={selectedDate} />
          </>
        }
        title={dayTitle(selectedDate, today)}
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" aria-label="Previous day" onClick={() => void setDate(shiftDateKey(selectedDate, -1))}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <TextLink disabled={isToday} onClick={() => void setDate(today)}>
                Today
              </TextLink>
              <Button size="icon" variant="ghost" aria-label="Next day" onClick={() => void setDate(shiftDateKey(selectedDate, 1))}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </div>
            <Button variant="primary" onClick={() => openAddTask(selectedDate)}>
              <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
              Add task
            </Button>
          </>
        }
      />

      <dl aria-label="This day at a glance" className="m-0 grid grid-cols-2 border-y border-line py-4 md:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,2fr)]">
        <div className="flex flex-col gap-1 pr-4">
          <dt className="text-[13px] text-muted">Done</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">
            {stats.completed}
            <span className="text-[15px] font-normal text-muted"> of {stats.total}</span>
          </dd>
        </div>
        <div className="flex flex-col gap-1 border-l border-line px-4">
          <dt className="text-[13px] text-muted">Estimated</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">{formatMinutes(stats.estimatedMinutes)}</dd>
        </div>
        <div className="flex flex-col gap-1 pr-4 max-md:mt-4 md:border-l md:border-line md:px-4">
          <dt className="text-[13px] text-muted">Logged</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">{formatMinutes(stats.actualMinutes)}</dd>
        </div>
        <div className="flex flex-col justify-end gap-2 border-l border-line pl-4 max-md:mt-4">
          <dt className="flex items-baseline justify-between gap-3 text-[13px] text-muted">
            <span>Progress</span>
            <span className="font-mono tabular-nums">{stats.percent}%</span>
          </dt>
          <dd className="m-0 flex flex-col gap-1.5">
            <div
              role="progressbar"
              aria-label="Tasks completed"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={stats.percent}
              className="h-1.5 overflow-hidden rounded-full bg-line"
            >
              <div className="h-full rounded-full bg-signal transition-[width] duration-300" style={{ width: `${stats.percent}%` }} />
            </div>
            <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-accent" style={{ width: `${hoursShare}%` }} />
            </div>
            <span className="text-[12px] text-muted">Tasks done, then hours logged against the estimate</span>
          </dd>
        </div>
      </dl>

      <div className="flex min-w-0 flex-col gap-10">
        {isToday && overdue.length > 0 ? (
          <section aria-labelledby="overdue-head">
            <SectionHead
              id="overdue-head"
              title="Overdue"
              aside={
                <span className="font-medium text-urg">
                  {overdue.length} {overdue.length === 1 ? 'task' : 'tasks'} from earlier days
                </span>
              }
            />
            <ul className={cn(ruledList, 'mt-2.5 border-t-urg/60')}>
              {overdue.map((task) => (
                <li
                  key={task.id}
                  className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto_auto] items-center gap-4 max-md:grid-cols-[4rem_minmax(0,1fr)_auto] max-md:gap-x-2.5 max-md:gap-y-2 border-b border-line py-2.5"
                >
                  <span className="font-mono text-[13px] text-urg tabular-nums">
                    {task.taskDate ? formatDayMonth(task.taskDate) : ''}
                  </span>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[15px] font-medium">{task.title}</span>
                    {task.estimatedMinutes > 0 ? (
                      <span className="text-[13px] text-muted">{formatMinutes(task.estimatedMinutes)} estimated</span>
                    ) : null}
                  </div>
                  <PriorityChip priority={task.priority} />
                  <Button size="sm" variant="soft" className="max-md:col-start-2 max-md:justify-self-start" onClick={() => void moveTask(task, today)}>
                    Move to today
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="tasks-head">
          <SectionHead
            id="tasks-head"
            title="Tasks"
            aside={tasks.length > 0 ? `${tasks.length} planned` : undefined}
            action={
              <>
                <Segmented label="Show" value={filter} options={FILTERS} onChange={setFilter} />
                <label className="flex items-center gap-2 text-[13px] text-muted">
                  <span className="sr-only">Sort by</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as TaskSort)}
                    className="h-8 cursor-pointer rounded-[7px] border border-line bg-panel px-2 text-[13px] font-medium text-text hover:border-line-strong"
                  >
                    {SORTS.map(({ value, label }) => (
                      <option key={value} value={value}>
                        Sort: {label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            }
          />
          {pickedVisible.length > 0 ? (
            <div
              role="region"
              aria-label="Selected tasks"
              className="sticky top-0 z-10 mt-2.5 flex flex-wrap items-center gap-2 rounded-[8px] bg-panel px-3 py-2.5 shadow-sheet"
            >
              <span className="mr-auto text-[14px]">
                <span className="font-semibold tabular-nums">{pickedVisible.length}</span> selected
              </span>
              {targets.map(({ id, label }) => (
                <Button key={id} size="sm" variant="primary" disabled={moving} onClick={() => void moveTicked(id)}>
                  <ArrowRightLeft size={13} aria-hidden="true" />
                  Move to {label}
                </Button>
              ))}
              {pickedVisible.length < visible.length ? (
                <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(visible.map((t) => t.id)))}>
                  Select all
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={stopPicking}>
                Clear
              </Button>
            </div>
          ) : null}
          {moveNote ? (
            <p role="status" className="m-0 mt-2.5 rounded-[8px] bg-ok-bg px-3 py-2 text-[13px] text-ok">
              {moveNote}
            </p>
          ) : null}
          {visible.length > 0 ? (
            <ul className={cn(ruledList, 'mt-2.5')}>
              {visible.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  selected={task.id === selectedTaskId}
                  picked={picked.has(task.id)}
                  // Ticking exists to move tasks to another space, so not without one.
                  onPick={targets.length > 0 ? togglePick : undefined}
                />
              ))}
            </ul>
          ) : (
            <p className="m-0 mt-2.5 border-y border-t-line-strong border-b-line py-6 text-muted">
              {loading
                ? 'Loading…'
                : tasks.length === 0
                  ? `Nothing planned for ${isToday ? 'today' : 'this day'} yet.`
                  : `No ${filter} tasks.`}
            </p>
          )}
          <button
            type="button"
            onClick={() => openAddTask(selectedDate)}
            className="flex w-full cursor-pointer items-center gap-2.5 border-0 border-b border-line bg-transparent py-3 pl-1 text-left text-[14px] text-muted transition-colors hover:text-text"
          >
            <Plus size={15} aria-hidden="true" />
            Add a task for {isToday ? 'today' : 'this day'}
          </button>
        </section>

        <EndOfDayNote date={selectedDate} onSaved={() => useTaskStore.setState((s) => ({ version: s.version + 1 }))} />
      </div>

      {selectedTask ? <TaskDetailPanel task={selectedTask} /> : null}
    </PageShell>
  );
}
