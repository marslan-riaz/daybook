import { endOfDay, startOfDay, startOfMonth, subDays } from 'date-fns';
import { RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PriorityChip } from '@/components/PriorityChip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { getRepositories } from '@/data';
import { formatDayShort, formatLongDate, formatMinutes, formatStartTime, toDateKey, todayKey } from '@/domain/time';
import type { Task } from '@/domain/types';
import { TaskDetailPanel } from '@/features/daily/TaskDetailPanel';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';

type Range = '7' | '30' | 'month' | '90';

const RANGES: { value: Range; label: string }[] = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: '90', label: 'Last 90 days' },
];

function rangeStart(range: Range, now: Date): Date {
  if (range === 'month') return startOfMonth(now);
  return startOfDay(subDays(now, Number(range) - 1));
}

const completedDay = (task: Task) => (task.completedAt ? toDateKey(new Date(task.completedAt)) : '');

/** Everything finished, grouped by the day it was completed, with Reopen. */
export function CompletedPage() {
  const version = useTaskStore((s) => s.version);
  const { toggleComplete, select, selectedTaskId } = useTaskStore();
  const [range, setRange] = useState<Range>('7');
  const [query, setQuery] = useState('');
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const now = new Date();
    getRepositories()
      .then((repos) => repos.tasks.listCompleted(rangeStart(range, now).toISOString(), endOfDay(now).toISOString()))
      .then((list) => !cancelled && (setTasks(list), setError(null)))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [range, version]);

  // Close a side panel opened elsewhere, and when leaving this screen.
  useEffect(() => {
    select(null);
    return () => select(null);
  }, [select]);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const visible = (tasks ?? []).filter(
      (t) => !needle || [t.title, t.description, t.notes, t.category].some((f) => f.toLowerCase().includes(needle)),
    );
    const byDay = new Map<string, Task[]>();
    for (const task of visible) {
      const day = completedDay(task);
      byDay.set(day, [...(byDay.get(day) ?? []), task]);
    }
    return [...byDay.entries()].map(([day, list]) => ({
      day,
      tasks: list,
      actual: list.reduce((sum, t) => sum + t.actualMinutes, 0),
    }));
  }, [tasks, query]);

  const total = groups.reduce((n, g) => n + g.tasks.length, 0);
  const totalMinutes = groups.reduce((n, g) => n + g.actual, 0);
  const selected = tasks?.find((t) => t.id === selectedTaskId) ?? null;
  const today = todayKey();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Completed Tasks</h1>
          <span className="text-muted">
            {total} {total === 1 ? 'task' : 'tasks'} · {formatMinutes(totalMinutes)} logged
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {RANGES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={range === value}
            onClick={() => setRange(value)}
            className={
              range === value
                ? 'h-[30px] cursor-pointer rounded-full border border-accent bg-soft px-3 text-[13px] font-semibold text-atext'
                : 'h-[30px] cursor-pointer rounded-full border border-line bg-panel px-3 text-[13px] font-medium text-text hover:bg-raised'
            }
          >
            {label}
          </button>
        ))}
        <div className="flex-1" />
        <Input
          type="search"
          aria-label="Filter completed tasks"
          placeholder="Filter by text"
          className="h-[30px] w-[220px]"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="m-0 rounded-lg bg-urg-bg px-3 py-2 text-urg">
          Could not load completed tasks: {error}
        </p>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {tasks === null ? (
            <p className="m-0 text-muted">Loading…</p>
          ) : groups.length === 0 ? (
            <p className="m-0 rounded-[14px] border border-line bg-panel px-4 py-6 text-muted shadow-card">
              {query ? 'No completed tasks match.' : 'Nothing completed in this period.'}
            </p>
          ) : (
            groups.map((group) => (
              <section
                key={group.day}
                aria-label={formatLongDate(group.day)}
                className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-card"
              >
                <header className="flex items-center justify-between gap-2 border-b border-line bg-side px-4 py-2">
                  <span className="text-sm font-semibold">
                    {group.day === today ? 'Today' : formatLongDate(group.day)}
                  </span>
                  <span className="text-xs text-muted">
                    {group.tasks.length} done · {formatMinutes(group.actual)}
                  </span>
                </header>
                <ul className="m-0 list-none p-0">
                  {group.tasks.map((task) => (
                    <li
                      key={task.id}
                      className={cn(
                        'flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0',
                        task.id === selectedTaskId && 'bg-soft',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => select(task.id === selectedTaskId ? null : task.id)}
                        className="flex min-w-0 flex-[1_1_200px] cursor-pointer flex-col gap-0.5 border-0 bg-transparent p-0 text-left"
                      >
                        <span className="truncate font-medium">{task.title}</span>
                        <span className="text-xs text-muted">
                          {[
                            task.completedAt ? `Done ${formatStartTime(new Date(task.completedAt).toTimeString().slice(0, 5))}` : '',
                            task.taskDate && task.taskDate !== group.day ? `planned ${formatDayShort(task.taskDate)}` : '',
                            task.taskDate === null ? 'unscheduled' : '',
                            task.category,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </button>
                      <PriorityChip priority={task.priority} />
                      <span className="w-28 text-right text-[13px] tabular-nums">
                        {formatMinutes(task.actualMinutes)} <span className="text-muted">/ {formatMinutes(task.estimatedMinutes)}</span>
                      </span>
                      <Button size="sm" onClick={() => void toggleComplete(task)}>
                        <RotateCcw size={13} aria-hidden="true" />
                        Reopen
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
        {selected ? <TaskDetailPanel task={selected} /> : null}
      </div>
    </div>
  );
}
