import { endOfDay, startOfDay, startOfMonth, subDays } from 'date-fns';
import { RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PriorityChip } from '@/components/PriorityChip';
import { SourceTag } from '@/components/SourceTag';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { PageError, PageHeader, PageShell, RuledEmpty, SectionHead, Segmented, ruledList } from '@/components/ui/page';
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
    <PageShell>
      <PageHeader
        eyebrow={
          <span className="font-mono tabular-nums">
            {total} {total === 1 ? 'task' : 'tasks'} · {formatMinutes(totalMinutes)} logged
          </span>
        }
        title="Completed Tasks"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<Range> label="Period" value={range} options={RANGES} onChange={setRange} />
        <Input
          type="search"
          aria-label="Filter completed tasks"
          placeholder="Filter by text"
          className="h-8 w-[240px]"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {error ? <PageError>Could not load completed tasks: {error}</PageError> : null}

      <div className="flex min-w-0 flex-col gap-10">
        <div className="flex min-w-0 flex-col gap-10">
          {tasks === null ? (
            <p className="m-0 text-muted">Loading…</p>
          ) : groups.length === 0 ? (
            <RuledEmpty>{query ? 'No completed tasks match.' : 'Nothing completed in this period.'}</RuledEmpty>
          ) : (
            groups.map((group) => (
              <section key={group.day} aria-label={formatLongDate(group.day)}>
                <SectionHead
                  title={group.day === today ? 'Today' : formatLongDate(group.day)}
                  aside={
                    <span className="font-mono tabular-nums">
                      {group.tasks.length} done · {formatMinutes(group.actual)}
                    </span>
                  }
                />
                <ul className={cn(ruledList, 'mt-2.5')}>
                  {group.tasks.map((task) => {
                    const selected = task.id === selectedTaskId;
                    return (
                      <li
                        key={task.id}
                        className={cn(
                          'relative grid grid-cols-[4.75rem_minmax(0,1fr)_auto_auto_auto] items-center gap-x-3.5 gap-y-2 border-b border-line py-2.5 pr-1 pl-1 max-md:flex max-md:flex-wrap transition-colors hover:bg-raised',
                          selected && 'bg-raised',
                        )}
                      >
                        {selected ? (
                          <span aria-hidden="true" className="absolute top-2 bottom-2 -left-px w-[2px] rounded-full bg-signal" />
                        ) : null}
                        <span className="pl-2 font-mono text-[13px] text-muted tabular-nums">
                          <span className="sr-only">Done </span>
                          {task.completedAt ? formatStartTime(new Date(task.completedAt).toTimeString().slice(0, 5)) : '—'}
                        </span>
                        <button
                          type="button"
                          onClick={() => select(selected ? null : task.id)}
                          aria-expanded={selected}
                          className="flex min-w-0 cursor-pointer flex-col gap-0.5 border-0 bg-transparent p-0 text-left text-text max-md:flex-1 max-md:basis-[calc(100%-6.5rem)]"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[15px] font-medium">{task.title}</span>
                            <SourceTag task={task} />
                          </span>
                          {(() => {
                            const meta = [
                              task.taskDate && task.taskDate !== group.day ? `planned ${formatDayShort(task.taskDate)}` : '',
                              task.taskDate === null ? 'unscheduled' : '',
                              task.category,
                            ]
                              .filter(Boolean)
                              .join(' · ');
                            return meta ? <span className="truncate text-[13px] text-muted">{meta}</span> : null;
                          })()}
                        </button>
                        <PriorityChip priority={task.priority} />
                        <span className="w-[6.5rem] text-right font-mono max-md:flex-1 max-md:text-left text-[13px] tabular-nums">
                          {formatMinutes(task.actualMinutes)} <span className="text-muted">/ {formatMinutes(task.estimatedMinutes)}</span>
                        </span>
                        <Button size="sm" variant="soft" onClick={() => void toggleComplete(task)}>
                          <RotateCcw size={13} aria-hidden="true" />
                          Reopen
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
        {selected ? <TaskDetailPanel task={selected} /> : null}
      </div>
    </PageShell>
  );
}
