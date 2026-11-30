import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  className?: string;
}

/** Task checkbox. `label` is read by screen readers; the visible title sits next to it. */
export function Checkbox({ checked, onChange, label, className }: CheckboxProps) {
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
        'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md border-[1.5px] transition-colors',
        checked ? 'border-accent bg-accent text-on-accent' : 'border-muted bg-transparent hover:border-accent',
        className,
      )}
    >
      {checked ? <Check size={13} strokeWidth={3.2} aria-hidden="true" /> : null}
    </button>
  );
}
