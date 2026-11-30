import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { reminderBucket, sortByDue, toLocalDateTime } from '@/domain/reminders';
import { todayKey } from '@/domain/time';
import { ReminderList } from '@/features/reminders/ReminderList';
import { useNow } from '@/hooks/useNow';
import { useReminderStore } from '@/stores/reminderStore';
import { useUiStore } from '@/stores/uiStore';

const LIMIT = 4;

/** Dashboard card: reminders due now first, then the next upcoming ones. */
export function UpcomingReminders() {
  const reminders = useReminderStore((s) => s.reminders);
  const navigate = useUiStore((s) => s.navigate);
  const now = useNow(true, 60_000);

  const { shown, dueCount, more } = useMemo(() => {
    const today = todayKey();
    const nowLocal = toLocalDateTime(now);
    const sorted = sortByDue(reminders);
    const due = sorted.filter((r) => reminderBucket(r, today, nowLocal) === 'due');
    const upcoming = sorted.filter((r) => reminderBucket(r, today, nowLocal) === 'upcoming');
    const all = [...due, ...upcoming];
    return { shown: all.slice(0, LIMIT), dueCount: due.length, more: Math.max(0, all.length - LIMIT) };
  }, [reminders, now]);

  return (
    <>
      <div className="flex min-h-[30px] items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">Upcoming reminders</h2>
          {dueCount > 0 ? <span className="text-[13px] font-medium text-urg">{dueCount} due</span> : null}
        </div>
        <Button size="sm" onClick={() => navigate('reminders')}>
          {more > 0 ? `View all (${more} more)` : 'View all'}
        </Button>
      </div>
      <div className="border-t border-line-strong">
        <ReminderList reminders={shown} empty="No reminders coming up." />
      </div>
    </>
  );
}
