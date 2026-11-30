import { CalendarOff } from 'lucide-react';
import type { DateKey } from '@/domain/types';
import { LEAVE_KIND_LABEL, dayOff, leaveOn, type Leave } from '@/domain/workCalendar';
import { cn } from '@/lib/utils';
import { useWorkCalendar } from '@/stores/leaveStore';
import { useSettingsStore } from '@/stores/settingsStore';

/** "Annual leave · notifications paused" for a day that is not a working day; nothing otherwise. */
export function DayOffNote({ date, className }: { date: DateKey; className?: string }) {
  const calendar = useWorkCalendar();
  const quiet = useSettingsStore((s) => s.quietOnDaysOff);
  const reason = dayOff(date, calendar);
  if (!reason) return null;
  const leave = reason === 'leave' ? (leaveOn(date, calendar.leaves) as Leave | undefined) : undefined;
  const label = leave ? LEAVE_KIND_LABEL[leave.kind] : 'Day off';
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium',
        leave ? 'bg-warn-bg text-warn' : 'bg-raised text-muted',
        className,
      )}
      title={leave?.note || undefined}
    >
      <CalendarOff size={12} aria-hidden="true" />
      {label}
      {quiet ? ' · notifications paused' : ''}
    </span>
  );
}
