import { CalendarOff, ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { WEEKDAYS } from '@/domain/recurrence';
import { formatDate, formatDayMonth, todayKey } from '@/domain/time';
import {
  LEAVE_KIND_LABEL,
  describeWorkingDays,
  leaveLength,
  leaveWorkingDays,
  splitLeaves,
  type Leave,
} from '@/domain/workCalendar';
import { cn } from '@/lib/utils';
import { useLeaveStore } from '@/stores/leaveStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';

function LeaveRow({ leave, workingDays, past }: { leave: Leave; workingDays: number[]; past?: boolean }) {
  const openLeaveDialog = useUiStore((s) => s.openLeaveDialog);
  const removeLeave = useLeaveStore((s) => s.removeLeave);
  const [confirm, setConfirm] = useState(false);
  const today = todayKey();
  const now = leave.startDate <= today && today <= leave.endDate;
  const days = leaveLength(leave);
  const working = leaveWorkingDays(leave, workingDays);
  const range =
    leave.startDate === leave.endDate ? formatDate(leave.startDate) : `${formatDayMonth(leave.startDate)} – ${formatDate(leave.endDate)}`;

  return (
    <li className={cn('flex flex-wrap items-center gap-2 border-b border-line py-2.5 last:border-b-0', past && 'opacity-70')}>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          {range}
          {now ? <span className="rounded-full bg-warn-bg px-2 text-[11px] font-semibold text-warn">On leave now</span> : null}
        </span>
        <span className="text-xs text-muted">
          {LEAVE_KIND_LABEL[leave.kind]} · {working} working {working === 1 ? 'day' : 'days'}
          {working !== days ? ` (${days} in total)` : ''}
          {leave.note ? ` · ${leave.note}` : ''}
        </span>
      </div>
      {confirm ? (
        <>
          <Button size="sm" onClick={() => setConfirm(false)}>
            Keep
          </Button>
          <Button size="sm" variant="danger" onClick={() => void removeLeave(leave.id)}>
            Delete leave
          </Button>
        </>
      ) : (
        <>
          <Button size="icon" variant="ghost" aria-label={`Edit leave ${range}`} title="Edit" onClick={() => openLeaveDialog({ leave })}>
            <Pencil size={13} aria-hidden="true" />
          </Button>
          <Button size="icon" variant="ghost" aria-label={`Delete leave ${range}`} title="Delete" onClick={() => setConfirm(true)}>
            <Trash2 size={13} aria-hidden="true" />
          </Button>
        </>
      )}
    </li>
  );
}

/** Working days, quiet notifications on days off, and the list of leaves. */
export function WorkCalendarSettings() {
  const { workingDays, quietOnDaysOff, setWorkingDays, setQuietOnDaysOff } = useSettingsStore();
  const leaves = useLeaveStore((s) => s.leaves);
  const openLeaveDialog = useUiStore((s) => s.openLeaveDialog);
  const [showPast, setShowPast] = useState(false);
  const today = todayKey();
  const { current, past } = splitLeaves(leaves, today);

  return (
    <section className="flex max-w-xl flex-col gap-5 rounded-[14px] border border-line bg-panel p-6 shadow-card">
      <div className="flex flex-col">
        <h2 className="m-0 font-display text-base font-semibold">Working days and leave</h2>
        <span className="text-xs text-muted">
          Days off and leave are marked on the Calendar and the weekly board.
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <span className="font-medium">Working days</span>
        <div role="group" aria-label="Working days" className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((day) => {
            const on = workingDays.includes(day.iso);
            return (
              <Button
                key={day.iso}
                size="sm"
                aria-pressed={on}
                aria-label={day.long}
                variant={on ? 'selected' : 'default'}
                className="w-12 px-0"
                // At least one working day must stay selected.
                disabled={on && workingDays.length === 1}
                onClick={() => void setWorkingDays(on ? workingDays.filter((d) => d !== day.iso) : [...workingDays, day.iso])}
              >
                {day.short}
              </Button>
            );
          })}
        </div>
        <span className="text-xs text-muted">{describeWorkingDays(workingDays)}</span>
      </div>

      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-accent"
          checked={quietOnDaysOff}
          onChange={(e) => void setQuietOnDaysOff(e.target.checked)}
        />
        <span className="flex flex-col">
          <span className="font-medium">Pause notifications on days off and leave</span>
          <span className="text-xs text-muted">
            No planning reminder on those days. Reminders due then alert on your next working day, so nothing is lost.
          </span>
        </span>
      </label>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">Leave</span>
          <Button size="sm" onClick={() => openLeaveDialog({ date: today })}>
            <Plus size={13} aria-hidden="true" />
            Add leave
          </Button>
        </div>
        {current.length > 0 ? (
          <ul className="m-0 list-none p-0">
            {current.map((leave) => (
              <LeaveRow key={leave.id} leave={leave} workingDays={workingDays} />
            ))}
          </ul>
        ) : (
          <p className="m-0 flex items-center gap-2 text-[13px] text-muted">
            <CalendarOff size={14} aria-hidden="true" />
            No upcoming leave.
          </p>
        )}
        {past.length > 0 ? (
          <>
            <button
              type="button"
              aria-expanded={showPast}
              onClick={() => setShowPast((v) => !v)}
              className="flex cursor-pointer items-center gap-1 self-start border-0 bg-transparent p-0 text-xs font-medium text-muted hover:text-text"
            >
              {showPast ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
              Past leave ({past.length})
            </button>
            {showPast ? (
              <ul className="m-0 list-none p-0">
                {past.map((leave) => (
                  <LeaveRow key={leave.id} leave={leave} workingDays={workingDays} past />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
