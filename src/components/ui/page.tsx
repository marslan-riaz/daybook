import { createContext, useContext, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Shared page furniture for the Coral layout (the Dashboard's language):
 * a quiet eyebrow over a large title, section heads over a strong rule,
 * hairline-ruled lists, cotton sheets for the one thing on a page that matters most.
 */

export function PageShell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mx-auto flex w-full max-w-[1240px] flex-col gap-8', className)}>{children}</div>;
}

/**
 * App-wide buttons at the end of every page header. The Mac app puts the light/dark switch here;
 * the hosted web app has none. Passed in so this file never imports the local stores.
 */
export const HeaderTools = createContext<ReactNode>(null);

export function PageHeader({
  eyebrow,
  title,
  actions,
  children,
}: {
  /** Small line above the title: a date, a range, a count. */
  eyebrow?: ReactNode;
  title: ReactNode;
  /** Buttons on the right. */
  actions?: ReactNode;
  /** Extra content under the title (navigation, a status). */
  children?: ReactNode;
}) {
  const tools = useContext(HeaderTools);
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {eyebrow ? <span className="flex flex-wrap items-center gap-2 text-[14px] text-muted">{eyebrow}</span> : null}
        <h1 className="m-0 font-display text-[34px] leading-[1.05] font-semibold tracking-[-0.03em] [overflow-wrap:break-word]">
          {title}
        </h1>
        {children}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {tools ? (
          <>
            <span aria-hidden="true" className={actions ? 'mx-1 h-5 w-px bg-line max-md:hidden' : 'hidden'} />
            {tools}
          </>
        ) : null}
      </div>
    </header>
  );
}

/** A section heading with an optional status beside it and an action on the right. */
export function SectionHead({
  title,
  aside,
  action,
  as: Tag = 'h2',
  className,
  id,
}: {
  title: ReactNode;
  aside?: ReactNode;
  action?: ReactNode;
  as?: 'h2' | 'h3';
  className?: string;
  id?: string;
}) {
  return (
    <div className={cn('flex min-h-[30px] items-center justify-between gap-3 max-md:flex-wrap', className)}>
      <div className="flex min-w-0 items-baseline gap-2.5">
        <Tag
          id={id}
          className={cn(
            'm-0 font-display font-semibold',
            Tag === 'h2' ? 'text-lg tracking-[-0.02em]' : 'text-[15px] tracking-[-0.01em]',
          )}
        >
          {title}
        </Tag>
        {aside ? <span className="text-[13px] whitespace-nowrap text-muted">{aside}</span> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 max-md:shrink max-md:justify-start">{action}</div> : null}
    </div>
  );
}

/** The cotton sheet: the lit card used for the page's centrepiece. */
export function Sheet({ children, className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn('rounded-[8px] bg-panel p-7 shadow-sheet', className)} {...props}>
      {children}
    </section>
  );
}

/** Classes for a list that sits under a section head: a strong top rule, hairlines between rows. */
export const ruledList = 'm-0 list-none border-t border-line-strong p-0';
export const ruledRow = 'border-b border-line';

/** An empty state under a ruled head. */
export function RuledEmpty({ children }: { children: ReactNode }) {
  return <p className="m-0 border-t border-line-strong pt-4 text-muted">{children}</p>;
}

/** An underlined text action, quieter than a button (e.g. "Daily Tasks →" links). */
export function TextLink({ className, type, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type ?? 'button'}
      className={cn(
        'inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-[6px] border-0 bg-transparent px-1.5 text-[13px] font-medium whitespace-nowrap text-text underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-signal-ink active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55',
        className,
      )}
      {...props}
    />
  );
}

/** A segmented control: one choice among a few (filters, view modes). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex rounded-[8px] bg-side p-[3px] max-md:flex-wrap', className)}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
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

/** A labelled figure on a hairline grid (Estimated 4h, Actual 2h 10m...). */
export function Figure({ label, value, tone }: { label: ReactNode; value: ReactNode; tone?: 'urg' }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className={cn('m-0 font-display text-2xl font-semibold tabular-nums', tone === 'urg' && 'text-urg')}>{value}</dd>
    </div>
  );
}

/** Small error banner for a page that could not load. */
export function PageError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 rounded-[8px] bg-urg-bg px-4 py-3 text-urg">
      {children}
    </p>
  );
}
