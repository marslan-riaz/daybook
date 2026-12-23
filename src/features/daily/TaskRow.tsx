import { Play, Square } from 'lucide-react';
import { PriorityChip } from '@/components/PriorityChip';
import { SourceTag } from '@/components/SourceTag';
import { Button } from '@/components/ui/button';
import { formatMinutes, formatStartTime } from '@/domain/time';
import type { Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';
import { TaskRowView } from './TaskRowView';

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
    <TaskRowView
      title={task.title}
      done={done}
      selected={selected}
      repeats={Boolean(task.seriesId)}
      onOpen={() => select(selected ? null : task.id)}
      onToggle={() => void toggleComplete(task)}
      meta={
        task.startTime || task.category || task.source === 'agent' ? (
          <>
            {task.startTime ? (
              <span title="Start time" className={cn('shrink-0 font-mono tabular-nums', running && 'text-signal-ink')}>
                {formatStartTime(task.startTime)}
              </span>
            ) : null}
            <SourceTag task={task} />
            {task.category ? <span className="truncate">{task.category}</span> : null}
          </>
        ) : null
      }
      full={{
        picked,
        onPick: onPick && (() => onPick(task.id)),
        priority: <PriorityChip priority={task.priority} />,
        hours: (
          <span className="w-[6.5rem] text-right font-mono text-[13px] tabular-nums">
            {formatMinutes(task.actualMinutes)} <span className="text-muted">/ {formatMinutes(task.estimatedMinutes)}</span>
          </span>
        ),
        timer: (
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
        ),
      }}
    />
  );
}
