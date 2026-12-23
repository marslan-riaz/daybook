import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { addMonths, endOfMonth, format, startOfMonth } from 'date-fns';
import { Bell, CalendarOff, ChevronLeft, ChevronRight, FileSpreadsheet, Plus, Repeat } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell, Segmented, TextLink } from '@/components/ui/page';
import { getRepositories } from '@/data';
import { isOpenReminder } from '@/domain/reminders';
import {
  formatDate,
  formatDayMonth,
  formatLongDate,
  formatMinutes,
  formatStartTime,
  fromDateKey,
  shiftDateKey,
  toDateKey,
  todayKey,
  weekKeys,
  weekStartOf,
} from '@/domain/time';
import type { DateKey, Priority, Reminder, Task } from '@/domain/types';
import { TaskDetailPanel } from '@/features/daily/TaskDetailPanel';
import { cn } from '@/lib/utils';
import { LEAVE_KIND_LABEL, dayOff, leaveOn, type Leave, type WorkCalendar } from '@/domain/workCalendar';
import { useWorkCalendar } from '@/stores/leaveStore';
import { ensureOccurrences } from '@/stores/occurrences';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';
import { ExportDialog } from './ExportDialog';

type View = 'month' | 'week' | 'day';

const DOT: Record<Priority, string> = { urgent: 'bg-urg', high: 'bg-high', medium: 'bg-med', low: 'bg-low' };

type Item = { kind: 'task'; task: Task } | { kind: 'reminder'; reminder: Reminder };
const itemId = (item: Item) => (item.kind === 'task' ? `task:${item.task.id}` : `reminder:${item.reminder.id}`);

/** The days shown for a view, first to last. */
function visibleDays(view: View, anchor: DateKey): DateKey[] {
  if (view === 'day') return [anchor];
  if (view === 'week') return weekKeys(anchor);
  const first = weekStartOf(toDateKey(startOfMonth(fromDateKey(anchor))));
  const last = weekKeys(toDateKey(endOfMonth(fromDateKey(anchor))))[6];
  const days: DateKey[] = [];
  for (let d = first; d <= last; d = shiftDateKey(d, 1)) days.push(d);
  return days;
}

function useCalendarTasks(from: DateKey, to: DateKey): Task[] | null {
  const version = useTaskStore((s) => s.version);
  const [state, setState] = useState<{ key: string; tasks: Task[] } | null>(null);
  const key = `${from}|${to}`;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const repos = await getRepositories();
      // Repeating tasks show from today on (the window is capped in ensureOccurrences).
      await ensureOccurrences(repos, from, to);
      const tasks = await repos.tasks.listInRange(from, to);
      if (!cancelled) setState({ key, tasks });
    })().catch((error) => console.error('Could not load the calendar', error));
    return () => {
      cancelled = true;
    };
  }, [from, to, key, version]);
  return state?.key === key ? state.tasks : null;
}

function Chip({ item, large, onOpen, overlay }: { item: Item; large?: boolean; onOpen?: () => void; overlay?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: itemId(item), disabled: overlay });
  const done = item.kind === 'task' ? item.task.status === 'completed' : item.reminder.status !== 'active';
  const title = item.kind === 'task' ? item.task.title : item.reminder.title;
  const time = item.kind === 'task' ? item.task.startTime : item.reminder.dueTime;
  // A month cell on a phone is about 45px wide: only the mark fits, and the day opens the rest.
  const phone = large || overlay ? '' : 'max-md:sr-only';
  return (
    <button
      ref={overlay ? undefined : setNodeRef}
      type="button"
      {...(overlay ? {} : attributes)}
      {...(overlay ? {} : listeners)}
      onClick={onOpen}
      title={title}
      className={cn(
        'flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 px-1.5 text-left transition-colors',
        large ? 'py-1.5 text-[13px]' : 'py-[3px] text-[12px]',
        !large && !overlay && 'max-md:h-6 max-md:w-auto',
        item.kind === 'reminder' ? 'bg-soft text-atext hover:bg-raised' : 'bg-transparent text-text hover:bg-raised',
        isDragging && 'opacity-40',
        overlay && 'bg-panel shadow-sheet',
      )}
    >
      {item.kind === 'task' ? (
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT[item.task.priority])} aria-hidden="true" />
      ) : (
        <Bell size={11} className="shrink-0" aria-label="Reminder" />
      )}
      {time ? <span className={cn('shrink-0 font-mono text-muted tabular-nums', phone)}>{formatStartTime(time)}</span> : null}
      <span className={cn('truncate', phone, large && 'font-medium', done && 'font-normal text-muted line-through decoration-line-strong')}>
        {title}
      </span>
      {item.kind === 'task' && item.task.seriesId ? <Repeat size={10} className={cn('shrink-0 text-muted', phone)} aria-label="Repeats" /> : null}
      {large && item.kind === 'task' && item.task.estimatedMinutes > 0 ? (
        <span className="ml-auto shrink-0 font-mono text-[12px] text-muted tabular-nums">{formatMinutes(item.task.estimatedMinutes)}</span>
      ) : null}
    </button>
  );
}

function DayCell({
  date,
  items,
  view,
  inMonth,
  onOpenDay,
  onOpenItem,
  calendar,
}: {
  date: DateKey;
  items: Item[];
  view: View;
  inMonth: boolean;
  onOpenDay: () => void;
  onOpenItem: (item: Item) => void;
  calendar: WorkCalendar;
}) {
  const openLeaveDialog = useUiStore((s) => s.openLeaveDialog);
  const off = dayOff(date, calendar);
  // The calendar's leaves are full Leave records (see useWorkCalendar).
  const leave = off === 'leave' ? (leaveOn(date, calendar.leaves) as Leave | undefined) : undefined;
  const { setNodeRef, isOver } = useDroppable({ id: `day:${date}` });
  const today = date === todayKey();
  const limit = view === 'month' ? 3 : Infinity;
  const shown = items.slice(0, limit);
  const hidden = items.length - shown.length;
  const minutes = items.reduce((sum, i) => sum + (i.kind === 'task' ? i.task.estimatedMinutes : 0), 0);

  return (
    <div
      ref={setNodeRef}
      aria-current={today ? 'date' : undefined}
      className={cn(
        'flex min-w-0 flex-col border-r border-b border-line transition-colors',
        view === 'month' ? 'min-h-[116px] gap-0.5 p-1.5 max-md:min-h-[72px] max-md:p-0.5' : cn('gap-1 p-2 md:min-h-[60vh]', view === 'day' && 'min-h-[40vh]'),
        off === 'weekend' && inMonth && 'bg-side/60',
        off === 'leave' && 'bg-warn-bg/40',
        isOver && 'bg-soft',
      )}
    >
      <div className="mb-0.5 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={onOpenDay}
          aria-label={`Open ${formatLongDate(date)}`}
          className={cn(
            'flex h-6 min-w-6 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1 font-mono text-[13px] tabular-nums transition-colors hover:bg-raised',
            today ? 'font-semibold text-signal-ink' : inMonth ? 'text-text' : 'text-muted/70',
          )}
        >
          {view === 'month' ? (
            fromDateKey(date).getDate()
          ) : (
            <span className="font-sans text-[13px] font-medium">{format(fromDateKey(date), 'EEE')}</span>
          )}
          {today ? <span aria-hidden="true" className="h-1 w-1 rounded-full bg-signal" /> : null}
        </button>
        {view !== 'month' ? (
          <span className={cn('font-mono text-[12px] tabular-nums', today ? 'text-signal-ink' : 'text-muted')}>
            {formatDayMonth(date)}
          </span>
        ) : null}
        {leave ? (
          <button
            type="button"
            title={`${LEAVE_KIND_LABEL[leave.kind]}${leave.note ? ` · ${leave.note}` : ''} · click to edit`}
            onClick={() => openLeaveDialog({ leave })}
            className={cn('min-w-0 cursor-pointer truncate rounded-[4px] border-0 bg-warn-bg px-1.5 text-[11px] font-medium text-warn', view === 'month' && 'max-md:sr-only')}
          >
            {LEAVE_KIND_LABEL[leave.kind]}
          </button>
        ) : off === 'weekend' && view !== 'month' ? (
          <span className="text-[11px] text-muted">Day off</span>
        ) : null}
        {minutes > 0 && view !== 'day' ? (
          <span className={cn('font-mono text-[11px] text-muted tabular-nums', view === 'month' && 'max-md:hidden')}>{formatMinutes(minutes)}</span>
        ) : null}
      </div>
      <div className={cn('flex min-w-0 flex-col gap-0.5', view === 'month' && 'max-md:flex-row max-md:flex-wrap', !inMonth && 'opacity-60')}>
        {shown.map((item) => (
          <Chip key={itemId(item)} item={item} large={view !== 'month'} onOpen={() => onOpenItem(item)} />
        ))}
      </div>
      {hidden > 0 ? (
        <button
          type="button"
          onClick={onOpenDay}
          className="cursor-pointer border-0 bg-transparent px-1.5 text-left font-mono text-[11px] text-muted tabular-nums hover:text-text"
        >
          +{hidden} <span className={view === 'month' ? 'max-md:sr-only' : undefined}>more</span>
        </button>
      ) : null}
    </div>
  );
}

/** Month, week and day views of tasks and reminders. Drag an item to another day to reschedule it. */
export function CalendarPage() {
  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState<DateKey>(todayKey());
  const [exportOpen, setExportOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Optimistic moves until the reload arrives: item id -> new date. */
  const [moved, setMoved] = useState<Record<string, DateKey>>({});

  const days = useMemo(() => visibleDays(view, anchor), [view, anchor]);
  const tasks = useCalendarTasks(days[0], days[days.length - 1]);
  const reminders = useReminderStore((s) => s.reminders);
  const { updateTask, select, selectedTaskId } = useTaskStore();
  const reschedule = useReminderStore((s) => s.reschedule);
  const openAddTask = useUiStore((s) => s.openAddTask);
  const navigate = useUiStore((s) => s.navigate);
  const focusReminder = useUiStore((s) => s.focusReminder);
  const openLeaveDialog = useUiStore((s) => s.openLeaveDialog);
  const calendar = useWorkCalendar();

  useEffect(() => setMoved({}), [tasks, reminders]);
  useEffect(() => () => select(null), [select]);

  const byDay = useMemo(() => {
    const map = new Map<DateKey, Item[]>();
    const push = (date: DateKey, item: Item) => map.set(date, [...(map.get(date) ?? []), item]);
    for (const task of tasks ?? []) if (task.taskDate) push(moved[`task:${task.id}`] ?? task.taskDate, { kind: 'task', task });
    for (const reminder of reminders.filter(isOpenReminder)) {
      push(moved[`reminder:${reminder.id}`] ?? reminder.nextDueDate, { kind: 'reminder', reminder });
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const ta = a.kind === 'task' ? a.task.startTime : a.reminder.dueTime;
        const tb = b.kind === 'task' ? b.task.startTime : b.reminder.dueTime;
        return (ta ?? '99:99').localeCompare(tb ?? '99:99') || (a.kind === 'task' ? a.task.sortOrder : 0) - (b.kind === 'task' ? b.task.sortOrder : 0);
      });
    }
    return map;
  }, [tasks, reminders, moved]);

  const allItems = useMemo(() => [...byDay.values()].flat(), [byDay]);
  const activeItem = activeId ? allItems.find((i) => itemId(i) === activeId) : undefined;
  const selectedTask = tasks?.find((t) => t.id === selectedTaskId) ?? null;

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Hold, then drag: a plain swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );

  const onDragStart = ({ active }: DragStartEvent) => setActiveId(String(active.id));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    if (!over) return;
    const date = String(over.id).replace(/^day:/, '');
    const id = String(active.id);
    const item = allItems.find((i) => itemId(i) === id);
    if (!item) return;
    if (item.kind === 'task') {
      if (item.task.taskDate === date) return;
      setMoved((m) => ({ ...m, [id]: date }));
      void updateTask(item.task.id, { taskDate: date });
    } else {
      if (item.reminder.nextDueDate === date) return;
      setMoved((m) => ({ ...m, [id]: date }));
      void reschedule(item.reminder, date, item.reminder.dueTime);
    }
  };

  const openItem = (item: Item) => {
    if (item.kind === 'task') select(item.task.id === selectedTaskId ? null : item.task.id);
    else {
      focusReminder(item.reminder.id);
      navigate('reminders');
    }
  };

  const step = (direction: 1 | -1) => {
    if (view === 'day') setAnchor((a) => shiftDateKey(a, direction));
    else if (view === 'week') setAnchor((a) => shiftDateKey(a, 7 * direction));
    else setAnchor((a) => toDateKey(addMonths(fromDateKey(a), direction)));
  };

  const title =
    view === 'month'
      ? format(fromDateKey(anchor), 'MMMM yyyy')
      : view === 'week'
        ? `${formatDayMonth(days[0])} – ${formatDate(days[6])}`
        : formatLongDate(anchor);

  return (
    <PageShell>
      <PageHeader
        eyebrow="Calendar"
        title={title}
        actions={
          <>
            <Button onClick={() => openLeaveDialog({ date: view === 'day' ? anchor : todayKey() })}>
              <CalendarOff size={15} aria-hidden="true" />
              Add leave
            </Button>
            <Button onClick={() => setExportOpen(true)}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              Export to Excel
            </Button>
            <Button variant="primary" onClick={() => openAddTask(view === 'day' ? anchor : todayKey())}>
              <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
              Add task
            </Button>
          </>
        }
      />

      <div className="flex items-start gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" aria-label="Previous" onClick={() => step(-1)}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <TextLink onClick={() => setAnchor(todayKey())}>Today</TextLink>
              <Button size="icon" variant="ghost" aria-label="Next" onClick={() => step(1)}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </div>
            <Segmented<View>
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'month', label: 'Month' },
                { value: 'week', label: 'Week' },
                { value: 'day', label: 'Day' },
              ]}
            />
          </div>
          {tasks === null ? <p className="m-0 text-[13px] text-muted">Loading…</p> : null}
          <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
            {view === 'month' ? (
              <div className="border-t border-line-strong">
                <div className="grid grid-cols-7 border-b border-line">
                  {days.slice(0, 7).map((d) => (
                    <span key={d} className="px-2.5 py-2 text-[13px] text-muted max-md:px-1 max-md:text-[12px]">
                      {format(fromDateKey(d), 'EEE')}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-7 [&>*:nth-child(7n)]:border-r-0">
                  {days.map((d) => (
                    <DayCell
                      key={d}
                      date={d}
                      view={view}
                      items={byDay.get(d) ?? []}
                      inMonth={fromDateKey(d).getMonth() === fromDateKey(anchor).getMonth()}
                      onOpenDay={() => {
                        setAnchor(d);
                        setView('day');
                      }}
                      onOpenItem={openItem}
                      calendar={calendar}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div
                className={cn(
                  'grid border-t border-line-strong [&>*:last-child]:border-r-0',
                  view === 'week' ? 'md:grid-cols-7' : 'grid-cols-1',
                )}
              >
                {days.map((d) => (
                  <DayCell
                    key={d}
                    date={d}
                    view={view}
                    items={byDay.get(d) ?? []}
                    inMonth
                    onOpenDay={() => {
                      setAnchor(d);
                      setView('day');
                    }}
                    onOpenItem={openItem}
                    calendar={calendar}
                  />
                ))}
              </div>
            )}
            <DragOverlay>{activeItem ? <Chip item={activeItem} large={view !== 'month'} overlay /> : null}</DragOverlay>
          </DndContext>
          <p className="m-0 text-[13px] text-muted">
            Drag a task or reminder to another day to reschedule it. Click a task to edit it, a reminder to open it, a day
            number to see that day.
          </p>
        </div>
        {selectedTask ? <TaskDetailPanel task={selectedTask} /> : null}
      </div>

      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
    </PageShell>
  );
}
