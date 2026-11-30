import { PRIORITY_LABEL } from '@/domain/tasks';
import type { Priority } from '@/domain/types';
import { cn } from '@/lib/utils';

const STYLES: Record<Priority, string> = {
  urgent: 'bg-urg-bg text-urg',
  high: 'bg-high-bg text-high',
  medium: 'bg-med-bg text-med',
  low: 'bg-low-bg text-low',
};

export function PriorityChip({ priority, className }: { priority: Priority; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium whitespace-nowrap',
        STYLES[priority],
        className,
      )}
    >
      {PRIORITY_LABEL[priority]}
    </span>
  );
}
