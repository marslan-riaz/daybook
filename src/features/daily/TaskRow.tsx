import { Play, Repeat, Square } from 'lucide-react';
import { PriorityChip } from '@/components/PriorityChip';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { formatMinutes, formatStartTime } from '@/domain/time';
import type { Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';

export function TaskRow({ task, selected }: { task: Task; selected: boolean }) {
  const { toggleComplete, select, startTimer, stopTimer } = useTaskStore();
  const done = task.status === 'completed';
  const running = task.timerStartedAt !== null;
  const meta = [formatStartTime(task.startTime), task.category].filter(Boolean).join(' · ');

  return (
    <li
      className={cn(
        'flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-b-0',
        selected && 'bg-soft',
      )}
    >
      <Checkbox
        checked={done}
        onChange={() => void toggleComplete(task)}
        label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
      />
      <button
        type="button"
        onClick={() => select(selected ? null : task.id)}
        aria-expanded={selected}
        className="flex min-w-0 flex-[1_1_200px] cursor-pointer flex-col gap-0.5 border-0 bg-transparent p-0 text-left"
      >
        <span className={cn('flex items-center gap-1.5 truncate font-medium', done && 'text-muted line-through')}>
          {task.seriesId ? <Repeat size={12} className="shrink-0 text-muted" aria-label="Repeats" /> : null}
          <span className="truncate">{task.title}</span>
        </span>
        {meta ? <span className="text-xs text-muted">{meta}</span> : null}
      </button>
      <PriorityChip priority={task.priority} />
      <span className="w-28 text-right text-[13px] tabular-nums">
        {formatMinutes(task.actualMinutes)} <span className="text-muted">/ {formatMinutes(task.estimatedMinutes)}</span>
      </span>
      <Button
        size="icon"
        variant={running ? 'primary' : 'default'}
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
