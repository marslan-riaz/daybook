import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** `done` (coral, a finished task) or `select` (ink, a task picked for a bulk action). */
  tone?: 'done' | 'select';
  className?: string;
}

/** Task checkbox. `label` is read by screen readers; the visible title sits next to it. */
export function Checkbox({ checked, onChange, label, tone = 'done', className }: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
      className={cn(
        'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] transition-colors',
        tone === 'select'
          ? checked
            ? 'border-accent bg-accent text-on-accent'
            : 'border-line-strong bg-panel hover:border-accent'
          : checked
            ? 'border-signal-ink bg-signal-ink text-on-accent'
            : 'border-line-strong bg-panel hover:border-signal-ink',
        className,
      )}
    >
      {checked ? <Check size={13} strokeWidth={3.2} aria-hidden="true" /> : null}
    </button>
  );
}
