import type { ReactNode } from 'react';
import { SectionHead, ruledList } from '@/components/ui/page';
import { cn } from '@/lib/utils';

/** One settings group: a section head, an optional line of context, then hairline-ruled rows. */
export function SettingsGroup({
  id,
  title,
  description,
  action,
  children,
  after,
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** The rows (SettingRow or other `li`s). */
  children: ReactNode;
  /** Anything under the rows: a status line, a confirmation. */
  after?: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <SectionHead id={id} title={title} action={action} />
      {description ? <p className="m-0 mt-1 max-w-[60ch] text-[13px] text-muted">{description}</p> : null}
      <ul className={cn(ruledList, 'mt-3')}>{children}</ul>
      {after ? <div className="mt-3 flex flex-col gap-3">{after}</div> : null}
    </section>
  );
}

/** A setting: label and description on the left, its control on the right. */
export function SettingRow({
  title,
  description,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <li className={cn('flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-line py-4', className)}>
      <div className="flex min-w-0 flex-1 basis-[260px] flex-col gap-0.5">
        {title ? <span className="text-[15px] font-medium">{title}</span> : null}
        {description ? <span className="text-[13px] text-muted">{description}</span> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center gap-3 max-md:max-w-full max-md:shrink">{children}</div> : null}
    </li>
  );
}

/** An on/off switch. On is the active mark, so it takes the signal colour. */
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-6 w-10 shrink-0 cursor-pointer rounded-full border-0 transition-colors',
        checked ? 'bg-signal-ink' : 'bg-line-strong',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-panel shadow-card transition-transform',
          checked && 'translate-x-4',
        )}
      />
    </button>
  );
}

/** A one-of-a-few choice with radio semantics (works with numeric values, unlike the page Segmented). */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap rounded-[8px] bg-side p-[3px]">
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'h-[26px] cursor-pointer rounded-[6px] border-0 px-3 text-[13px] font-medium whitespace-nowrap transition-colors',
              active ? 'bg-panel text-text shadow-card' : 'bg-transparent text-muted hover:text-text',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
