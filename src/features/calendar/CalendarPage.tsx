import {
  DndContext,
  DragOverlay,
  PointerSensor,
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
  return (
    <button
      ref={overlay ? undefined : setNodeRef}
      type="button"
      {...(overlay ? {} : attributes)}
      {...(overlay ? {} : listeners)}
      onClick={onOpen}
      title={title}
      className={cn(
        'flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-0 px-1.5 text-left',
        large ? 'py-1.5 text-[13px]' : 'py-0.5 text-xs',
        item.kind === 'reminder' ? 'bg-soft text-atext' : 'bg-panel text-text hover:bg-raised',
        isDragging && 'opacity-40',
        overlay && 'shadow-lg ring-2 ring-accent',
      )}
    >
      {item.kind === 'task' ? (
        <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[item.task.priority])} aria-hidden="true" />
      ) : (
        <Bell size={11} className="shrink-0" aria-label="Reminder" />
      )}
      {time ? <span className="shrink-0 text-muted tabular-nums">{formatStartTime(time)}</span> : null}
      <span className={cn('truncate', done && 'text-muted line-through')}>{title}</span>
      {item.kind === 'task' && item.task.seriesId ? <Repeat size={10} className="shrink-0 text-muted" aria-label="Repeats" /> : null}
      {large && item.kind === 'task' && item.task.estimatedMinutes > 0 ? (
        <span className="ml-auto shrink-0 text-muted tabular-nums">{formatMinutes(item.task.estimatedMinutes)}</span>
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
      className={cn(
        'flex min-w-0 flex-col gap-1 border-line p-1.5 transition-colors',
        view === 'month' ? 'min-h-[112px] border-r border-b' : 'min-h-[60vh] rounded-[12px] border bg-side',
        !inMonth && 'bg-raised',
        off === 'weekend' && inMonth && 'bg-side',
        off === 'leave' && 'bg-warn-bg/40',
        isOver && 'bg-soft',
      )}
    >
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={onOpenDay}
          aria-label={`Open ${formatLongDate(date)}`}
          className={cn(
            'flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full border-0 px-1.5 text-xs font-semibold',
            today ? 'bg-accent text-on-accent' : 'bg-transparent text-text hover:bg-raised',
            !inMonth && !today && 'text-muted',
          )}
        >
          {view === 'month' ? fromDateKey(date).getDate() : format(fromDateKey(date), 'EEE')}
        </button>
        {view !== 'month' ? <span className="text-[11px] text-muted">{formatDayMonth(date)}</span> : null}
        {leave ? (
          <button
            type="button"
            title={`${LEAVE_KIND_LABEL[leave.kind]}${leave.note ? ` · ${leave.note}` : ''} · click to edit`}
            onClick={() => openLeaveDialog({ leave })}
            className="min-w-0 cursor-pointer truncate rounded-full border-0 bg-warn-bg px-1.5 text-[10.5px] font-semibold text-warn"
          >
            {LEAVE_KIND_LABEL[leave.kind]}
          </button>
        ) : off === 'weekend' && view !== 'month' ? (
          <span className="text-[10.5px] text-muted">Day off</span>
        ) : null}
        {minutes > 0 && view !== 'day' ? <span className="text-[11px] text-muted tabular-nums">{formatMinutes(minutes)}</span> : null}
      </div>
      {shown.map((item) => (
        <Chip key={itemId(item)} item={item} large={view !== 'month'} onOpen={() => onOpenItem(item)} />
      ))}
      {hidden > 0 ? (
        <button type="button" onClick={onOpenDay} className="cursor-pointer border-0 bg-transparent px-1.5 text-left text-[11px] text-muted hover:text-atext">
          +{hidden} more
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

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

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
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Calendar</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="icon" aria-label="Previous" onClick={() => step(-1)}>
              <ChevronLeft size={14} aria-hidden="true" />
            </Button>
            <span className="min-w-[170px] text-center font-medium">{title}</span>
            <Button size="icon" aria-label="Next" onClick={() => step(1)}>
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
            <Button size="sm" onClick={() => setAnchor(todayKey())}>
              Today
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="View" className="flex rounded-[10px] border border-line bg-side p-[3px]">
            {(['month', 'week', 'day'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                onClick={() => setView(v)}
                className={cn(
                  'h-7 cursor-pointer rounded-[7px] border-0 px-3.5 text-[13px] capitalize',
                  view === v ? 'bg-panel font-semibold text-text shadow-card' : 'bg-transparent font-medium text-muted',
                )}
              >
                {v}
              </button>
            ))}
          </div>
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
        </div>
      </div>

      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1">
          {tasks === null ? <p className="m-0 text-muted">Loading…</p> : null}
          <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
            {view === 'month' ? (
              <div className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-card">
                <div className="grid grid-cols-7 border-b border-line bg-side">
                  {days.slice(0, 7).map((d) => (
                    <span key={d} className="px-2 py-1.5 text-xs font-semibold text-muted">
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
              <div className={cn('grid gap-2', view === 'week' ? 'grid-cols-7' : 'grid-cols-1')}>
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
          <p className="mt-2 mb-0 text-xs text-muted">
            Drag a task or reminder to another day to reschedule it. Click a task to edit it, a reminder to open it, a day
            number to see that day.
          </p>
        </div>
        {selectedTask ? (
          <div className="w-[380px] shrink-0">
            <TaskDetailPanel task={selectedTask} />
          </div>
        ) : null}
      </div>

      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
    </div>
  );
}
