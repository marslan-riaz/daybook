import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { TextLink } from '@/components/ui/page';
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
import { workspaceInfo } from '@/domain/workspaces';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { SettingRow, SettingsGroup, Toggle } from './SettingRow';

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
    <li
      className={cn(
        'grid grid-cols-[minmax(0,10.5rem)_minmax(0,1fr)_auto] items-center gap-x-4 border-b border-line py-3',
        past && 'opacity-70',
      )}
    >
      <span className="font-mono text-[13px] tabular-nums">{range}</span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
          {LEAVE_KIND_LABEL[leave.kind]}
          {now ? <span className="rounded-full bg-warn-bg px-2 text-[11px] font-semibold text-warn">On leave now</span> : null}
        </span>
        <span className="text-[13px] text-muted">
          <span className="font-mono tabular-nums">{working}</span> working {working === 1 ? 'day' : 'days'}
          {working !== days ? (
            <>
              {' '}
              (<span className="font-mono tabular-nums">{days}</span> in total)
            </>
          ) : (
            ''
          )}
          {leave.note ? ` · ${leave.note}` : ''}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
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
      </div>
    </li>
  );
}

/** Working days, quiet notifications on days off, and the list of leaves. */
export function WorkCalendarSettings() {
  const workspaceLabel = workspaceInfo(useWorkspaceStore((s) => s.active)).label;
  const { workingDays, quietOnDaysOff, setWorkingDays, setQuietOnDaysOff } = useSettingsStore();
  const leaves = useLeaveStore((s) => s.leaves);
  const openLeaveDialog = useUiStore((s) => s.openLeaveDialog);
  const [showPast, setShowPast] = useState(false);
  const today = todayKey();
  const { current, past } = splitLeaves(leaves, today);

  return (
    <>
      <SettingsGroup
        id="settings-work-days"
        title="Working days and leave"
        description={`For the ${workspaceLabel} workspace. Days off and leave are marked on the Calendar and the weekly board.`}
      >
        <SettingRow title="Working days" description={describeWorkingDays(workingDays)}>
          <div role="group" aria-label="Working days" className="flex flex-wrap gap-1">
            {WEEKDAYS.map((day) => {
              const on = workingDays.includes(day.iso);
              return (
                <Button
                  key={day.iso}
                  size="sm"
                  aria-pressed={on}
                  aria-label={day.long}
                  variant={on ? 'selected' : 'default'}
                  className="w-11 px-0"
                  // At least one working day must stay selected.
                  disabled={on && workingDays.length === 1}
                  onClick={() => void setWorkingDays(on ? workingDays.filter((d) => d !== day.iso) : [...workingDays, day.iso])}
                >
                  {day.short}
                </Button>
              );
            })}
          </div>
        </SettingRow>

        <SettingRow
          title="Pause notifications on days off and leave"
          description="No planning reminder on those days. Reminders due then alert on your next working day, so nothing is lost."
        >
          <Toggle label="Pause notifications on days off and leave" checked={quietOnDaysOff} onChange={(v) => void setQuietOnDaysOff(v)} />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup
        id="settings-leave"
        title="Leave"
        action={
          <Button size="sm" onClick={() => openLeaveDialog({ date: today })}>
            <Plus size={13} aria-hidden="true" />
            Add leave
          </Button>
        }
        after={
          past.length > 0 ? (
            <>
              <TextLink aria-expanded={showPast} onClick={() => setShowPast((v) => !v)} className="-ml-1.5 gap-1 self-start text-muted">
                {showPast ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                Past leave (<span className="font-mono tabular-nums">{past.length}</span>)
              </TextLink>
              {showPast ? (
                <ul className="m-0 list-none border-t border-line p-0">
                  {past.map((leave) => (
                    <LeaveRow key={leave.id} leave={leave} workingDays={workingDays} past />
                  ))}
                </ul>
              ) : null}
            </>
          ) : undefined
        }
      >
        {current.length > 0 ? (
          current.map((leave) => <LeaveRow key={leave.id} leave={leave} workingDays={workingDays} />)
        ) : (
          <SettingRow description="No upcoming leave." />
        )}
      </SettingsGroup>
    </>
  );
}
