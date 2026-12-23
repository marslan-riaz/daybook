import { Check, CircleCheck, Repeat } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

export interface TaskRowViewProps {
  title: string;
  done: boolean;
  selected: boolean;
  onOpen: () => void;
  onToggle: () => void;
  toggleDisabled?: boolean;
  repeats?: boolean;
  /** Small line under the title (start time, source, category, due date). */
  meta?: ReactNode;
  /**
   * The desktop row adds the select circle, priority, hours and timer.
   * Without them (the hosted preview) the row is title + complete only.
   */
  full?: {
    picked: boolean;
    onPick: () => void;
    priority: ReactNode;
    hours: ReactNode;
    timer: ReactNode;
  };
}

/**
 * The look of one task row, without any storage. `TaskRow` (desktop) and the hosted Personal
 * preview both render it, so the two lists stay the same.
 */
export function TaskRowView({ title, done, selected, onOpen, onToggle, toggleDisabled, repeats, meta, full }: TaskRowViewProps) {
  return (
    <li
      className={cn(
        'relative grid items-center gap-x-3.5 border-b border-line py-2.5 pr-1 pl-3 transition-colors hover:bg-raised',
        full ? 'grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto]' : 'grid-cols-[minmax(0,1fr)_auto]',
        (selected || full?.picked) && 'bg-raised',
      )}
    >
      {selected ? <span aria-hidden="true" className="absolute top-2 bottom-2 -left-px w-[2px] rounded-full bg-signal" /> : null}
      {full ? <Checkbox tone="select" checked={full.picked} onChange={full.onPick} label={`Select ${title}`} /> : null}
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={selected}
        className="flex min-w-0 cursor-pointer flex-col gap-0.5 border-0 bg-transparent p-0 text-left text-text"
      >
        <span className={cn('flex min-w-0 items-center gap-1.5 text-[15px] font-medium', done && 'text-muted line-through decoration-line-strong')}>
          {repeats ? <Repeat size={12} className="shrink-0 text-muted" aria-label="Repeats" /> : null}
          <span className="truncate">{title}</span>
        </span>
        {meta ? <span className="flex min-w-0 items-center gap-2 text-[13px] text-muted">{meta}</span> : null}
      </button>
      {full?.priority}
      {full?.hours}
      <Button
        size="icon"
        variant="ghost"
        aria-pressed={done}
        aria-label={`${done ? 'Reopen' : 'Complete'} ${title}`}
        title={done ? 'Completed. Click to reopen' : 'Mark as done'}
        disabled={toggleDisabled}
        className={cn('rounded-full', done ? 'text-signal-ink hover:text-signal-ink' : 'text-muted hover:text-text')}
        onClick={onToggle}
      >
        {done ? (
          <span aria-hidden="true" className="flex h-[19px] w-[19px] items-center justify-center rounded-full bg-signal-ink text-on-accent">
            <Check size={12} strokeWidth={3.2} />
          </span>
        ) : (
          <CircleCheck size={19} strokeWidth={1.8} aria-hidden="true" />
        )}
      </Button>
      {full?.timer}
    </li>
  );
}
