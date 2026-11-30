import type { ReactNode } from 'react';
import type { DueTone, TagColor } from '@/domain/reminders';
import { cn } from '@/lib/utils';

// Full class names (not built from strings) so Tailwind keeps them.
const TAG: Record<TagColor, { pill: string; dot: string }> = {
  blue: { pill: 'bg-tag-blue-bg text-tag-blue', dot: 'bg-tag-blue' },
  teal: { pill: 'bg-tag-teal-bg text-tag-teal', dot: 'bg-tag-teal' },
  violet: { pill: 'bg-tag-violet-bg text-tag-violet', dot: 'bg-tag-violet' },
  amber: { pill: 'bg-tag-amber-bg text-tag-amber', dot: 'bg-tag-amber' },
  pink: { pill: 'bg-tag-pink-bg text-tag-pink', dot: 'bg-tag-pink' },
  slate: { pill: 'bg-tag-slate-bg text-tag-slate', dot: 'bg-tag-slate' },
};

const TONE: Record<DueTone, string> = {
  overdue: 'bg-urg-bg text-urg',
  today: 'bg-warn-bg text-warn',
  upcoming: 'bg-raised text-muted',
  snoozed: 'bg-soft text-atext',
  paused: 'bg-raised text-muted',
  finished: 'bg-ok-bg text-ok',
};

const pill = 'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium whitespace-nowrap';

/** A coloured label, e.g. a reminder type. */
export function Tag({ color, children, className }: { color: TagColor; children: ReactNode; className?: string }) {
  return <span className={cn(pill, TAG[color].pill, className)}>{children}</span>;
}

export function TagDot({ color, className }: { color: TagColor; className?: string }) {
  return <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', TAG[color].dot, className)} />;
}

/** The due state of a reminder: Overdue (red), Today (amber), Snoozed (violet)... */
export function DueBadge({ tone, children, className }: { tone: DueTone; children: ReactNode; className?: string }) {
  return <span className={cn(pill, TONE[tone], className)}>{children}</span>;
}
