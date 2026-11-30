import { AlarmClock, CalendarClock, Check, MessageSquareReply, MoreHorizontal, Pause, Pencil, Play, Repeat, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Menu, type MenuEntry } from '@/components/ui/menu';
import { NotesText } from '@/components/NotesText';
import { DueBadge, Tag, TagDot } from '@/components/Tag';
import {
  describeRepeat,
  describeSnooze,
  dueTone,
  isRepeating,
  sentLabelFor,
  snoozeOptions,
  toLocalDateTime,
  typeColor,
  typeLabel,
  type DueTone,
} from '@/domain/reminders';
import { formatDayShort, formatDayTime, formatStartTime, todayKey } from '@/domain/time';
import type { Reminder } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useReminderStore } from '@/stores/reminderStore';
import { useUiStore } from '@/stores/uiStore';

/** The text of the due badge. `compact` keeps it short for narrow columns. */
function dueText(r: Reminder, tone: DueTone, today: string, compact: boolean): string {
  const time = r.dueTime ? ` ${formatStartTime(r.dueTime)}` : '';
  switch (tone) {
    case 'finished':
      return r.status === 'replied' ? 'Got a reply' : 'Done';
    case 'paused':
      return 'Paused';
    case 'snoozed':
      return compact || !r.snoozedUntil ? 'Snoozed' : describeSnooze(r.snoozedUntil, today);
    case 'overdue':
      return compact ? 'Overdue' : `Overdue · since ${formatDayShort(r.nextDueDate)}`;
    case 'today':
      return `Today${time}`;
    case 'upcoming':
      return `${formatDayShort(r.nextDueDate)}${compact ? '' : time}`;
  }
}

type Panel = 'reschedule' | 'delete' | null;

const ICON = 14;

export function ReminderItem({
  reminder,
  compact = false,
  highlighted = false,
}: {
  reminder: Reminder;
  compact?: boolean;
  highlighted?: boolean;
}) {
  const store = useReminderStore();
  const types = useReminderStore((s) => s.types);
  const openEdit = useUiStore((s) => s.openEditReminder);
  const [panel, setPanel] = useState<Panel>(null);
  const [date, setDate] = useState(reminder.nextDueDate);
  const [time, setTime] = useState(reminder.dueTime ?? '');
  const today = todayKey();
  const now = new Date();
  const tone = dueTone(reminder, today, toLocalDateTime(now));
  const color = typeColor(reminder.type, types);
  const typeName = typeLabel(reminder.type, types);
  const finished = reminder.status === 'replied' || reminder.status === 'done';
  const paused = reminder.status === 'paused';
  const active = !finished && !paused;
  const sentLabel = sentLabelFor(reminder.type);

  const openPanel = (next: Panel) => {
    setDate(reminder.nextDueDate);
    setTime(reminder.dueTime ?? '');
    setPanel(next);
  };

  const entries: MenuEntry[] = [];
  if (active && compact && reminder.untilReplied) {
    entries.push({ kind: 'item', label: 'Got a reply', icon: <MessageSquareReply size={ICON} />, onSelect: () => void store.gotReply(reminder) });
  }
  if (active) {
    entries.push({ kind: 'label', label: 'Snooze' });
    for (const option of snoozeOptions(now)) {
      entries.push({ kind: 'item', label: option.label, icon: <AlarmClock size={ICON} />, onSelect: () => void store.snooze(reminder, option.until) });
    }
    entries.push({ kind: 'separator' });
  }
  if (!finished) entries.push({ kind: 'item', label: 'Reschedule…', icon: <CalendarClock size={ICON} />, onSelect: () => openPanel('reschedule') });
  if (active) entries.push({ kind: 'item', label: 'Pause', icon: <Pause size={ICON} />, onSelect: () => void store.pause(reminder) });
  if (paused) entries.push({ kind: 'item', label: 'Resume', icon: <Play size={ICON} />, onSelect: () => void store.resume(reminder) });
  if (finished) entries.push({ kind: 'item', label: 'Reactivate', icon: <RotateCcw size={ICON} />, onSelect: () => void store.reactivate(reminder, today) });
  entries.push({ kind: 'item', label: 'Edit…', icon: <Pencil size={ICON} />, onSelect: () => openEdit(reminder) });
  entries.push({ kind: 'separator' });
  entries.push({ kind: 'item', label: 'Delete…', icon: <Trash2 size={ICON} />, danger: true, onSelect: () => openPanel('delete') });

  return (
    <li
      id={`reminder-${reminder.id}`}
      className={cn(
        'flex flex-col gap-1.5 border-b border-line transition-colors last:border-b-0 hover:bg-raised',
        compact ? 'px-2.5 py-2' : 'px-4 py-3',
        highlighted && 'bg-soft hover:bg-soft',
      )}
    >
      <div className="flex items-start gap-2">
        {compact && active ? (
          <button
            type="button"
            aria-label={`${sentLabel}: ${reminder.title}`}
            title={sentLabel}
            onClick={() => void store.markSent(reminder)}
            className="mt-px flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-line-strong bg-transparent text-transparent hover:border-accent hover:bg-soft hover:text-atext"
          >
            <Check size={11} strokeWidth={3} aria-hidden="true" />
          </button>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            title={reminder.title}
            className={cn(
              'font-medium break-words',
              compact ? 'line-clamp-2 text-[13px] leading-snug' : 'text-sm',
              finished && 'text-muted line-through',
            )}
          >
            {reminder.title}
          </span>
          {compact ? (
            <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
              <TagDot color={color} />
              <span className="truncate">{typeName}</span>
              <DueBadge tone={tone} className="h-[19px] px-1.5 text-[11.5px]">
                {dueText(reminder, tone, today, true)}
              </DueBadge>
              {reminder.untilReplied && active ? (
                <Repeat size={10} className="shrink-0" aria-label={describeRepeat(reminder)}>
                  <title>{describeRepeat(reminder)}</title>
                </Repeat>
              ) : null}
            </span>
          ) : (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              <Tag color={color}>{typeName}</Tag>
              <DueBadge tone={tone}>{dueText(reminder, tone, today, false)}</DueBadge>
              <span className="inline-flex items-center gap-1">
                {isRepeating(reminder) ? <Repeat size={11} aria-hidden="true" /> : null}
                {describeRepeat(reminder)}
              </span>
              {reminder.lastSentAt ? <span>Last sent {formatDayTime(new Date(reminder.lastSentAt))}</span> : null}
            </div>
          )}
          {reminder.notes && !compact ? <NotesText text={reminder.notes} className="mt-1" /> : null}
        </div>

        {!compact && active ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant="soft" onClick={() => void store.markSent(reminder)}>
              <Check size={13} aria-hidden="true" />
              {sentLabel}
            </Button>
            {reminder.untilReplied ? (
              <Button size="sm" onClick={() => void store.gotReply(reminder)}>
                <MessageSquareReply size={13} aria-hidden="true" />
                Got a reply
              </Button>
            ) : null}
          </div>
        ) : null}
        <Menu label={`More actions for ${reminder.title}`} trigger={<MoreHorizontal size={16} aria-hidden="true" />} entries={entries} />
      </div>

      {panel === 'reschedule' ? (
        <div className={cn('flex flex-wrap items-center gap-1.5', compact && 'pl-6')}>
          <Input type="date" aria-label="New date" className="h-8 w-[150px]" value={date} onChange={(e) => setDate(e.target.value)} />
          <Input type="time" aria-label="New time (optional)" className="h-8 w-[110px]" value={time} onChange={(e) => setTime(e.target.value)} />
          <Button size="sm" variant="primary" onClick={() => void store.reschedule(reminder, date, time || null).then((ok) => ok && setPanel(null))}>
            Save
          </Button>
          <Button size="sm" onClick={() => setPanel(null)}>
            Cancel
          </Button>
        </div>
      ) : null}

      {panel === 'delete' ? (
        <div className={cn('flex flex-wrap items-center gap-1.5', compact && 'pl-6')}>
          <span className="text-xs text-muted">Delete this reminder?</span>
          <Button size="sm" onClick={() => setPanel(null)}>
            Keep
          </Button>
          <Button size="sm" variant="danger" onClick={() => void store.removeReminder(reminder.id)}>
            Delete
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/**
 * A list of reminders. `compact` (weekly board, Dashboard): one tight row each, ✓ to mark
 * sent/done and ⋯ for the rest. `limit` shows the first few with "Show N more".
 */
export function ReminderList({
  reminders,
  empty,
  compact = true,
  highlightId = null,
  limit,
}: {
  reminders: Reminder[];
  empty: string;
  compact?: boolean;
  highlightId?: string | null;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (reminders.length === 0) return <p className="m-0 px-3 py-3 text-[13px] text-muted">{empty}</p>;
  const shown = limit && !expanded ? reminders.slice(0, limit) : reminders;
  const hidden = reminders.length - shown.length;
  return (
    <>
      <ul className="m-0 list-none p-0">
        {shown.map((r) => (
          <ReminderItem key={r.id} reminder={r} compact={compact} highlighted={r.id === highlightId} />
        ))}
      </ul>
      {limit && reminders.length > limit ? (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="w-full cursor-pointer border-0 border-t border-line bg-transparent px-3 py-2 text-left text-xs font-medium text-atext hover:bg-raised"
        >
          {expanded ? 'Show less' : `Show ${hidden} more`}
        </button>
      ) : null}
    </>
  );
}
