import { AlarmClock, CalendarClock, Check, MessageSquareReply, MoreHorizontal, Pause, Pencil, Play, Repeat, RotateCcw, Trash2 } from 'lucide-react';
import { useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Menu, closedAMenu, type MenuEntry } from '@/components/ui/menu';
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
import { formatDayMonth, formatDayShort, formatDayTime, formatStartTime, todayKey } from '@/domain/time';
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

/** The timetable column: the day (or Today) and the time the reminder next asks for attention. */
function DueColumn({ r, tone, today }: { r: Reminder; tone: DueTone; today: string }) {
  const [date, time] = tone === 'snoozed' && r.snoozedUntil ? r.snoozedUntil.split('T') : [r.nextDueDate, r.dueTime];
  return (
    <span
      className={cn(
        'flex flex-col pt-0.5 font-mono text-[13px] leading-snug tabular-nums',
        tone === 'overdue' ? 'text-urg' : tone === 'today' ? 'text-text' : 'text-muted',
      )}
    >
      <span>{date === today ? 'Today' : formatDayMonth(date)}</span>
      {time ? <span className={tone === 'today' ? 'text-muted' : undefined}>{formatStartTime(time)}</span> : null}
    </span>
  );
}

type Panel = 'reschedule' | 'delete' | null;

const ICON = 14;

/** Clicks on these belong to the control, not to the reminder row around it. */
const OWN_CLICK = 'button, a, input, select, textarea, label, [role="menu"], [data-own-click]';

/** The reminder's title as the button that opens it (Tab, then Enter or Space). */
function TitleButton({ title, onOpen, className }: { title: string; onOpen: (event: MouseEvent<HTMLButtonElement>) => void; className: string }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      title={title}
      onClick={onOpen}
      className={cn('max-w-full cursor-pointer self-start border-0 bg-transparent p-0 text-left font-[inherit] text-text hover:underline', className)}
    >
      {title}
    </button>
  );
}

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

  const open = () => openEdit(reminder);
  // A press that only closed a menu opens nothing, on the title or anywhere else in the row.
  const dismissing = useRef(false);
  const openFromTitle = (e: MouseEvent<HTMLButtonElement>) => {
    // `detail` is 0 for Enter and Space, which have no press that could have closed a menu.
    if (e.detail > 0 && dismissing.current) return;
    openEdit(reminder, e.currentTarget);
  };
  // The rest of the row opens it too, unless the press was on a control, closed a menu or selected text.
  const rowProps = {
    onPointerDown: (e: PointerEvent) => {
      dismissing.current = closedAMenu(e.nativeEvent);
    },
    onClick: (e: MouseEvent) => {
      if (dismissing.current || (e.target as Element).closest(OWN_CLICK) || window.getSelection()?.toString()) return;
      open();
    },
  };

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
  entries.push({ kind: 'item', label: 'Edit…', icon: <Pencil size={ICON} />, onSelect: open });
  entries.push({ kind: 'separator' });
  entries.push({ kind: 'item', label: 'Delete…', icon: <Trash2 size={ICON} />, danger: true, onSelect: () => openPanel('delete') });

  const reschedulePanel =
    panel === 'reschedule' ? (
      <div data-own-click className="flex flex-wrap items-center gap-1.5">
        <Input type="date" aria-label="New date" className="h-8 w-[150px]" value={date} onChange={(e) => setDate(e.target.value)} />
        <Input type="time" aria-label="New time (optional)" className="h-8 w-[110px]" value={time} onChange={(e) => setTime(e.target.value)} />
        <Button size="sm" variant="primary" onClick={() => void store.reschedule(reminder, date, time || null).then((ok) => ok && setPanel(null))}>
          Save
        </Button>
        <Button size="sm" onClick={() => setPanel(null)}>
          Cancel
        </Button>
      </div>
    ) : null;

  const deletePanel =
    panel === 'delete' ? (
      <div data-own-click className="flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] text-muted">Delete this reminder?</span>
        <Button size="sm" onClick={() => setPanel(null)}>
          Keep
        </Button>
        <Button size="sm" variant="danger" onClick={() => void store.removeReminder(reminder.id)}>
          Delete
        </Button>
      </div>
    ) : null;

  const menu = <Menu label={`More actions for ${reminder.title}`} trigger={<MoreHorizontal size={16} aria-hidden="true" />} entries={entries} />;

  if (compact) {
    return (
      <li
        id={`reminder-${reminder.id}`}
        {...rowProps}
        className={cn(
          'cursor-pointer relative flex flex-col gap-1.5 border-b border-line px-2 py-2.5 transition-colors hover:bg-raised',
          highlighted && 'bg-raised',
        )}
      >
        {highlighted ? <span aria-hidden="true" className="absolute top-2 bottom-2 -left-px w-[2px] rounded-full bg-signal" /> : null}
        <div className="flex items-start gap-2.5">
          {active ? (
            <button
              type="button"
              aria-label={`${sentLabel}: ${reminder.title}`}
              title={sentLabel}
              onClick={() => void store.markSent(reminder)}
              className="mt-px flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-line-strong bg-panel text-transparent transition-colors hover:border-signal-ink hover:text-signal-ink"
            >
              <Check size={11} strokeWidth={3} aria-hidden="true" />
            </button>
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <TitleButton
              title={reminder.title}
              onOpen={openFromTitle}
              className={cn(
                'line-clamp-2 text-[14px] leading-snug font-medium break-words',
                finished && 'text-muted line-through decoration-line-strong',
              )}
            />
            {/* Wraps instead of cutting the type name off when the list is narrow (the Weekly board). */}
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-muted">
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <TagDot color={color} />
                {typeName}
              </span>
              <DueBadge tone={tone} className="h-[19px] px-1.5 font-mono text-[11.5px] tabular-nums">
                {dueText(reminder, tone, today, true)}
              </DueBadge>
              {reminder.untilReplied && active ? (
                <Repeat size={10} className="shrink-0" aria-label={describeRepeat(reminder)}>
                  <title>{describeRepeat(reminder)}</title>
                </Repeat>
              ) : null}
            </span>
          </div>
          {menu}
        </div>
        {reschedulePanel ? <div className={cn(active && 'pl-7')}>{reschedulePanel}</div> : null}
        {deletePanel ? <div className={cn(active && 'pl-7')}>{deletePanel}</div> : null}
      </li>
    );
  }

  return (
    <li
      id={`reminder-${reminder.id}`}
      {...rowProps}
      className={cn(
        'cursor-pointer relative grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-4 max-md:grid-cols-[4.75rem_minmax(0,1fr)] max-md:gap-x-2 gap-y-2 border-b border-line py-3 pr-1 pl-1 transition-colors hover:bg-raised',
        highlighted && 'bg-raised',
      )}
    >
      {highlighted ? <span aria-hidden="true" className="absolute top-2 bottom-2 -left-px w-[2px] rounded-full bg-signal" /> : null}
      <span className="pl-2">
        <DueColumn r={reminder} tone={tone} today={today} />
      </span>
      <div className="flex min-w-0 items-start gap-3 max-md:flex-wrap max-md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1 max-md:basis-[calc(100%-3rem)]">
          <TitleButton
            title={reminder.title}
            onOpen={openFromTitle}
            className={cn('text-[15px] font-medium break-words', finished && 'text-muted line-through decoration-line-strong')}
          />
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
            <Tag color={color}>{typeName}</Tag>
            {tone !== 'upcoming' ? <DueBadge tone={tone}>{dueText(reminder, tone, today, false)}</DueBadge> : null}
            <span className="inline-flex items-center gap-1">
              {isRepeating(reminder) ? <Repeat size={11} aria-hidden="true" /> : null}
              {describeRepeat(reminder)}
            </span>
            {reminder.lastSentAt ? (
              <span>
                Last sent <span className="font-mono tabular-nums">{formatDayTime(new Date(reminder.lastSentAt))}</span>
              </span>
            ) : null}
          </div>
          {reminder.notes ? <NotesText text={reminder.notes} className="mt-1" /> : null}
        </div>

        {active ? (
          <div className="flex shrink-0 items-center gap-1.5 max-md:order-last max-md:w-full max-md:flex-wrap">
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
        {menu}
      </div>
      {reschedulePanel ? <div className="col-start-2">{reschedulePanel}</div> : null}
      {deletePanel ? <div className="col-start-2">{deletePanel}</div> : null}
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
  if (reminders.length === 0) return <p className={cn('m-0 py-4 text-muted', compact ? 'px-2 text-[13px]' : 'px-1')}>{empty}</p>;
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
          className="w-full cursor-pointer border-0 bg-transparent px-2 py-2.5 text-left text-[13px] font-medium text-text underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-signal-ink"
        >
          {expanded ? 'Show less' : `Show ${hidden} more`}
        </button>
      ) : null}
    </>
  );
}
