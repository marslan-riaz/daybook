import { Check, CircleCheck, Play, Repeat, Square } from 'lucide-react';
import { PriorityChip } from '@/components/PriorityChip';
import { SourceTag } from '@/components/SourceTag';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { formatMinutes, formatStartTime } from '@/domain/time';
import type { Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';

interface PickProps {
  /** Ticked for a bulk action (moving to another space). */
  picked?: boolean;
  onPick?: (taskId: string) => void;
}

/**
 * One task as a row: select, title (with start time, source and category under it), priority,
 * hours, complete, timer.
 * The circle on the left selects the task; the check button on the right completes it.
 */
export function TaskRow({ task, selected, picked = false, onPick }: { task: Task; selected: boolean } & PickProps) {
  const { toggleComplete, select, startTimer, stopTimer } = useTaskStore();
  const done = task.status === 'completed';
  const running = task.timerStartedAt !== null;

  return (
    <li
      className={cn(
        'relative grid grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto] items-center gap-x-3.5 border-b border-line py-2.5 pr-1 pl-3 transition-colors hover:bg-raised',
        (selected || picked) && 'bg-raised',
      )}
    >
      {selected ? <span aria-hidden="true" className="absolute top-2 bottom-2 -left-px w-[2px] rounded-full bg-signal" /> : null}
      <Checkbox tone="select" checked={picked} onChange={() => onPick?.(task.id)} label={`Select ${task.title}`} />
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
        {task.startTime || task.category || task.source === 'agent' ? (
          <span className="flex min-w-0 items-center gap-2 text-[13px] text-muted">
            {task.startTime ? (
              <span title="Start time" className={cn('shrink-0 font-mono tabular-nums', running && 'text-signal-ink')}>
                {formatStartTime(task.startTime)}
              </span>
            ) : null}
            <SourceTag task={task} />
            {task.category ? <span className="truncate">{task.category}</span> : null}
          </span>
        ) : null}
      </button>
      <PriorityChip priority={task.priority} />
      <span className="w-[6.5rem] text-right font-mono text-[13px] tabular-nums">
        {formatMinutes(task.actualMinutes)} <span className="text-muted">/ {formatMinutes(task.estimatedMinutes)}</span>
      </span>
      <Button
        size="icon"
        variant="ghost"
        aria-pressed={done}
        aria-label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
        title={done ? 'Completed. Click to reopen' : 'Mark as done'}
        className={cn('rounded-full', done ? 'text-signal-ink hover:text-signal-ink' : 'text-muted hover:text-text')}
        onClick={() => void toggleComplete(task)}
      >
        {done ? (
          <span aria-hidden="true" className="flex h-[19px] w-[19px] items-center justify-center rounded-full bg-signal-ink text-on-accent">
            <Check size={12} strokeWidth={3.2} />
          </span>
        ) : (
          <CircleCheck size={19} strokeWidth={1.8} aria-hidden="true" />
        )}
      </Button>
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
