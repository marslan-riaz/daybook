import { BellPlus, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { reminderBucket, sortByDue, toLocalDateTime, typeColor, typeOptions, type ReminderBucket } from '@/domain/reminders';
import { TagDot } from '@/components/Tag';
import { cn } from '@/lib/utils';
import { todayKey } from '@/domain/time';
import type { Reminder, ReminderType } from '@/domain/types';
import { useNow } from '@/hooks/useNow';
import { useReminderStore } from '@/stores/reminderStore';
import { useUiStore } from '@/stores/uiStore';
import { ReminderList } from './ReminderList';

const SECTIONS: { bucket: ReminderBucket; title: string; empty: string; collapsible?: boolean }[] = [
  { bucket: 'due', title: 'Due now', empty: 'Nothing due. You are up to date.' },
  { bucket: 'snoozed', title: 'Snoozed', empty: 'Nothing snoozed.' },
  { bucket: 'upcoming', title: 'Upcoming', empty: 'Nothing coming up.' },
  { bucket: 'paused', title: 'Paused', empty: 'Nothing paused.', collapsible: true },
  { bucket: 'finished', title: 'Finished', empty: 'Nothing finished yet.', collapsible: true },
];

export function RemindersPage() {
  const reminders = useReminderStore((s) => s.reminders);
  const load = useReminderStore((s) => s.load);
  const types = useReminderStore((s) => s.types);
  const openAddReminder = useUiStore((s) => s.openAddReminder);
  const focusId = useUiStore((s) => s.focusReminderId);
  const clearFocus = useUiStore((s) => s.focusReminder);
  const [type, setType] = useState<ReminderType | 'all'>('all');
  const [open, setOpen] = useState<Record<string, boolean>>({ paused: false, finished: false });
  // Re-sort every minute so snoozes that run out move back to "Due now".
  const now = useNow(true, 60_000);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const today = todayKey();
    const nowLocal = toLocalDateTime(now);
    const result: Record<ReminderBucket, Reminder[]> = { due: [], snoozed: [], upcoming: [], paused: [], finished: [] };
    for (const r of sortByDue(reminders)) {
      if (type !== 'all' && r.type !== type) continue;
      result[reminderBucket(r, today, nowLocal)].push(r);
    }
    result.snoozed.sort((a, b) => (a.snoozedUntil ?? '').localeCompare(b.snoozedUntil ?? ''));
    result.finished.reverse();
    return result;
  }, [reminders, type, now]);

  /** Open (not finished) reminders per type, plus the total under "all". */
  const openCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of reminders) {
      if (r.status === 'replied' || r.status === 'done') continue;
      counts[r.type] = (counts[r.type] ?? 0) + 1;
      counts.all = (counts.all ?? 0) + 1;
    }
    return counts;
  }, [reminders]);

  // A clicked notification: open its section and scroll to it.
  useEffect(() => {
    if (!focusId) return;
    const target = reminders.find((r) => r.id === focusId);
    if (!target) return;
    setType('all');
    const bucket = reminderBucket(target, todayKey(), toLocalDateTime(new Date()));
    setOpen((o) => ({ ...o, [bucket]: true }));
    const timer = window.setTimeout(() => {
      document.getElementById(`reminder-${focusId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 50);
    const clear = window.setTimeout(() => clearFocus(null), 4000);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
    };
  }, [focusId, reminders, clearFocus]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Reminders</h1>
          <span className="text-muted">
            Emails, conversations and meetings to follow up on. Daybook only reminds you; it never sends anything.
          </span>
        </div>
        <Button variant="primary" onClick={() => openAddReminder(todayKey())}>
          <BellPlus size={15} aria-hidden="true" />
          Add reminder
        </Button>
      </div>

      <div role="radiogroup" aria-label="Type" className="flex flex-wrap gap-2">
        {[{ value: 'all', label: 'All' }, ...typeOptions(types)].map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={type === value}
            onClick={() => setType(value)}
            className={
              type === value
                ? 'inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border border-accent bg-soft px-3 text-[13px] font-semibold text-atext'
                : 'inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border border-line bg-panel px-3 text-[13px] font-medium text-text hover:border-line-strong hover:bg-raised'
            }
          >
            {value !== 'all' ? <TagDot color={typeColor(value, types)} /> : null}
            {label}
            {openCounts[value] ? <span className="text-xs font-normal text-muted tabular-nums">{openCounts[value]}</span> : null}
          </button>
        ))}
      </div>

      <div className="flex max-w-3xl flex-col gap-5">
        {SECTIONS.map(({ bucket, title, empty, collapsible }) => {
          const list = groups[bucket];
          if (collapsible && list.length === 0) return null;
          if (bucket === 'snoozed' && list.length === 0) return null;
          const expanded = !collapsible || open[bucket];
          return (
            <section key={bucket} aria-label={title} className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-card">
              <button
                type="button"
                disabled={!collapsible}
                aria-expanded={expanded}
                onClick={() => setOpen((o) => ({ ...o, [bucket]: !o[bucket] }))}
                className="flex w-full items-center gap-2 border-0 border-b border-line bg-transparent px-4 py-2.5 text-left enabled:cursor-pointer"
              >
                {collapsible ? (
                  expanded ? (
                    <ChevronDown size={14} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" />
                  )
                ) : null}
                <span className="text-sm font-semibold">
                  {title}
                </span>
                <span
                  className={cn(
                    'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
                    bucket === 'due' && list.length > 0 ? 'bg-urg-bg text-urg' : 'bg-raised text-muted',
                  )}
                >
                  {list.length}
                </span>
              </button>
              {expanded ? <ReminderList reminders={list} empty={empty} compact={false} highlightId={focusId} /> : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
