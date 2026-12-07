import { Play, Repeat, Square } from 'lucide-react';
import { PriorityChip } from '@/components/PriorityChip';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { formatMinutes, formatStartTime } from '@/domain/time';
import type { Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';

/** One task as a timetable row: time, check, title, priority, hours, timer. */
export function TaskRow({ task, selected }: { task: Task; selected: boolean }) {
  const { toggleComplete, select, startTimer, stopTimer } = useTaskStore();
  const done = task.status === 'completed';
  const running = task.timerStartedAt !== null;

  return (
    <li
      className={cn(
        'relative grid grid-cols-[4.75rem_auto_minmax(0,1fr)_auto_auto_auto] items-center gap-x-3.5 border-b border-line py-2.5 pr-1 pl-1 transition-colors hover:bg-raised',
        selected && 'bg-raised',
      )}
    >
      {selected ? <span aria-hidden="true" className="absolute top-2 bottom-2 -left-px w-[2px] rounded-full bg-signal" /> : null}
      <span className={cn('pl-2 font-mono text-[13px] tabular-nums', running ? 'text-signal-ink' : 'text-muted')}>
        {task.startTime ? formatStartTime(task.startTime) : '—'}
      </span>
      <Checkbox
        checked={done}
        onChange={() => void toggleComplete(task)}
        label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
      />
      <button
        type="button"
        onClick={() => select(selected ? null : task.id)}
        aria-expanded={selected}
        className="flex min-w-0 cursor-pointer flex-col gap-0.5 border-0 bg-transparent p-0 text-left text-text"
      >
        <span className={cn('flex min-w-0 items-center gap-1.5 text-[15px] font-medium', done && 'text-muted line-through decoration-line-strong')}>
          {task.seriesId ? <Repeat size={12} className="shrink-0 text-muted" aria-label="Repeats" /> : null}
          <span className="truncate">{task.title}</span>
        </span>
        {task.category ? <span className="truncate text-[13px] text-muted">{task.category}</span> : null}
      </button>
      <PriorityChip priority={task.priority} />
      <span className="w-[6.5rem] text-right font-mono text-[13px] tabular-nums">
        {formatMinutes(task.actualMinutes)} <span className="text-muted">/ {formatMinutes(task.estimatedMinutes)}</span>
      </span>
      <Button
        size="icon"
        variant={running ? 'primary' : 'ghost'}
        className="rounded-full"
        disabled={done}
        aria-label={running ? `Stop timer for ${task.title}` : `Start timer for ${task.title}`}
        onClick={() => void (running ? stopTimer(task) : startTimer(task))}
      >
        {running ? (
          <Square size={11} fill="currentColor" aria-hidden="true" />
        ) : (
          <Play size={11} fill="currentColor" aria-hidden="true" />
        )}
      </Button>
    </li>
  );
}
