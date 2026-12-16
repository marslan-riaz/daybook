import { Bot, UserRound } from 'lucide-react';
import { taskSourceLabel } from '@/domain/tasks';
import type { Task } from '@/domain/types';
import { cn } from '@/lib/utils';

/**
 * Where a task came from. Lists show it only for agent-made tasks (most tasks are manual);
 * pass `showManual` to show "Manual" too, as the task details do.
 */
export function SourceTag({ task, showManual = false, className }: { task: Pick<Task, 'source' | 'agentName'>; showManual?: boolean; className?: string }) {
  if (task.source !== 'agent' && !showManual) return null;
  const agent = task.source === 'agent';
  const Icon = agent ? Bot : UserRound;
  return (
    <span
      title={agent ? `Created by ${task.agentName || 'an agent'} through the task bridge` : 'Created in Nudge'}
      className={cn(
        'inline-flex max-w-full shrink-0 items-center gap-1 rounded-[5px] px-1.5 py-px text-[11.5px] font-medium',
        agent ? 'bg-med-bg text-med' : 'bg-low-bg text-low',
        className,
      )}
    >
      <Icon size={11} strokeWidth={2} aria-hidden="true" />
      <span className="truncate">{taskSourceLabel(task)}</span>
    </span>
  );
}
