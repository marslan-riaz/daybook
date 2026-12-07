import { BellPlus, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell, SectionHead, Segmented, ruledList } from '@/components/ui/page';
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

  const typeFilter = [{ value: 'all', label: 'All' }, ...typeOptions(types)].map(({ value, label }) => ({
    value,
    label: (
      <span className="inline-flex items-center gap-1.5">
        {value !== 'all' ? <TagDot color={typeColor(value, types)} /> : null}
        {label}
        {openCounts[value] ? <span className="font-mono text-[12px] font-normal text-muted tabular-nums">{openCounts[value]}</span> : null}
      </span>
    ),
  }));

  return (
    <PageShell className="max-w-[960px]">
      <PageHeader
        eyebrow="Emails, conversations and meetings to follow up on. Daybook only reminds you; it never sends anything."
        title="Reminders"
        actions={
          <Button variant="primary" onClick={() => openAddReminder(todayKey())}>
            <BellPlus size={15} aria-hidden="true" />
            Add reminder
          </Button>
        }
      />

      <Segmented<ReminderType | 'all'> label="Type" value={type} options={typeFilter} onChange={setType} className="flex-wrap self-start" />

      <div className="flex flex-col gap-10">
        {SECTIONS.map(({ bucket, title, empty, collapsible }) => {
          const list = groups[bucket];
          if (collapsible && list.length === 0) return null;
          if (bucket === 'snoozed' && list.length === 0) return null;
          const expanded = !collapsible || open[bucket];
          const headId = `reminders-${bucket}-head`;
          const urgent = bucket === 'due' && list.length > 0;
          return (
            <section key={bucket} aria-labelledby={headId}>
              <SectionHead
                id={headId}
                title={
                  collapsible ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpen((o) => ({ ...o, [bucket]: !o[bucket] }))}
                      className="-ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1 font-[inherit] text-[length:inherit] text-text"
                    >
                      {expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                      {title}
                    </button>
                  ) : (
                    title
                  )
                }
                aside={<span className={cn('font-mono tabular-nums', urgent && 'font-medium text-urg')}>{urgent ? `${list.length} due` : list.length}</span>}
              />
              <div className={cn(ruledList, 'mt-2.5')}>
                {expanded ? <ReminderList reminders={list} empty={empty} compact={false} highlightId={focusId} /> : null}
              </div>
            </section>
          );
        })}
      </div>
    </PageShell>
  );
}
