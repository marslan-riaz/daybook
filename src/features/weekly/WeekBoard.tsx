import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { format } from 'date-fns';
import { CheckCheck, Plus, Repeat } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { PRIORITY_LABEL } from '@/domain/tasks';
import { formatDayMonth, formatMinutes, fromDateKey, todayKey } from '@/domain/time';
import type { DateKey, Task } from '@/domain/types';
import { UNSCHEDULED, buildBoard, dropPlacement, type Board, type ColumnId } from '@/domain/weekly';
import { SourceTag } from '@/components/SourceTag';
import { cn } from '@/lib/utils';
import { LEAVE_KIND_LABEL, dayOff, leaveOn, type Leave } from '@/domain/workCalendar';
import { useWorkCalendar } from '@/stores/leaveStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';

interface WeekBoardProps {
  weekStart: DateKey;
  days: DateKey[];
  tasks: Task[];
  /** Rendered under the Unscheduled column (the week's reminders). */
  unscheduledFooter: ReactNode;
}

function TaskCardBody({ task, weekStart, dragging }: { task: Task; weekStart: DateKey; dragging?: boolean }) {
  const toggleComplete = useTaskStore((s) => s.toggleComplete);
  const done = task.status === 'completed';
  const carried = task.taskDate === null && task.weekStart < weekStart;
  return (
    <div
      className={cn(
        'flex cursor-grab items-start gap-2 rounded-[8px] bg-panel px-2.5 py-2 shadow-card transition-colors hover:bg-raised',
        done && 'bg-transparent shadow-none',
        dragging && 'cursor-grabbing shadow-sheet',
      )}
    >
      <Checkbox
        checked={done}
        onChange={() => void toggleComplete(task)}
        label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
        className="mt-px h-4 w-4 rounded"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          title={task.title}
          className={cn(
            'line-clamp-2 text-[13px] leading-snug font-medium break-words',
            done && 'text-muted line-through decoration-line-strong',
          )}
        >
          {task.title}
        </span>
        <SourceTag task={task} className="self-start" />
        {done ||
        !(task.estimatedMinutes > 0 || task.seriesId || carried || task.priority === 'urgent' || task.priority === 'high') ? null : (
          <div className="flex items-center gap-1.5 text-[12px] text-muted">
            <span
              className={cn('h-1.5 w-1.5 shrink-0 rounded-full', PRIORITY_DOT[task.priority])}
              title={`${PRIORITY_LABEL[task.priority]} priority`}
              aria-label={`${PRIORITY_LABEL[task.priority]} priority`}
            />
            {task.priority === 'urgent' || task.priority === 'high' ? (
              <span className={task.priority === 'urgent' ? 'text-urg' : 'text-high'}>{PRIORITY_LABEL[task.priority]}</span>
            ) : null}
            {task.estimatedMinutes > 0 ? <span className="font-mono tabular-nums">{formatMinutes(task.estimatedMinutes)}</span> : null}
            {task.seriesId ? <Repeat size={10} aria-label="Repeats" /> : null}
            {carried ? <span className="truncate text-high">
                from <span className="font-mono tabular-nums">{formatDayMonth(task.weekStart)}</span>
              </span> : null}
          </div>
        )}
      </div>
    </div>
  );
}

const PRIORITY_DOT: Record<Task['priority'], string> = {
  urgent: 'bg-urg',
  high: 'bg-high',
  medium: 'bg-med',
  low: 'bg-low',
};

function SortableCard({ task, weekStart, selected }: { task: Task; weekStart: DateKey; selected: boolean }) {
  const select = useTaskStore((s) => s.select);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('list-none rounded-[8px]', isDragging && 'opacity-40', selected && 'ring-2 ring-signal')}
      {...attributes}
      {...listeners}
      aria-roledescription="Draggable task"
      onClick={() => select(selected ? null : task.id)}
    >
      <TaskCardBody task={task} weekStart={weekStart} />
    </li>
  );
}

function Column({
  id,
  title,
  subtitle,
  tasks,
  weekStart,
  isToday,
  selectedId,
  onAdd,
  footer,
  off = null,
}: {
  id: ColumnId;
  title: string;
  subtitle: string;
  tasks: Task[];
  weekStart: DateKey;
  isToday: boolean;
  selectedId: string | null;
  onAdd: () => void;
  footer?: ReactNode;
  /** A label such as "Annual leave" or "Day off" for days that are not working days. */
  off?: { label: string; leave: boolean } | null;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const [showDone, setShowDone] = useState(false);
  const pending = tasks.filter((t) => t.status !== 'completed');
  const done = tasks.filter((t) => t.status === 'completed');
  // Finished tasks fold into one line so the day shows what is left to do.
  const visible = showDone ? tasks : pending;
  const minutes = pending.reduce((sum, t) => sum + t.estimatedMinutes, 0);
  return (
    <section
      aria-label={title}
      className={cn(
        'relative flex w-full shrink-0 flex-col md:w-[224px] gap-2 overflow-hidden rounded-[8px] bg-side p-2',
        off && !isToday && 'bg-bg ring-1 ring-line ring-inset',
      )}
    >
      {isToday ? <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] bg-signal" /> : null}
      <header className="flex items-start justify-between gap-2 px-1 pt-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className={cn('flex flex-wrap items-center gap-1.5 text-[15px] font-medium', isToday && 'text-signal-ink')}>
            {title}
            {isToday ? <span className="text-[12px] font-medium">Today</span> : null}
            {off ? (
              <span
                className={cn(
                  'rounded-[6px] px-1.5 text-[11px] font-medium',
                  off.leave ? 'bg-warn-bg text-warn' : 'bg-raised text-muted',
                )}
              >
                {off.label}
              </span>
            ) : null}
          </span>
          <span className="font-mono text-[12px] text-muted tabular-nums">{subtitle}</span>
        </div>
        <span
          className="pt-0.5 font-mono text-[12px] whitespace-nowrap text-muted tabular-nums"
          title={`${pending.length} to do, ${formatMinutes(minutes)} estimated`}
        >
          {pending.length > 0 ? `${pending.length} · ${formatMinutes(minutes)}` : ''}
        </span>
      </header>
      <SortableContext id={id} items={visible.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul
          ref={setNodeRef}
          className={cn('m-0 flex min-h-12 flex-col gap-1.5 rounded-[8px] p-0 transition-colors', isOver && 'bg-raised ring-1 ring-line-strong')}
        >
          {visible.map((task) => (
            <SortableCard key={task.id} task={task} weekStart={weekStart} selected={task.id === selectedId} />
          ))}
        </ul>
      </SortableContext>
      {done.length > 0 ? (
        <button
          type="button"
          aria-expanded={showDone}
          onClick={() => setShowDone((v) => !v)}
          className="flex cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-[13px] text-muted hover:bg-raised hover:text-text"
        >
          <CheckCheck size={13} className="text-signal" aria-hidden="true" />
          {showDone ? 'Hide done' : `${done.length} done`}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onAdd}
        className="flex cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-[13px] text-muted hover:bg-raised hover:text-text"
      >
        <Plus size={13} aria-hidden="true" />
        Add task
      </button>
      {footer}
    </section>
  );
}

/** Unscheduled + the seven days. Drag between any columns and reorder within one. */
export function WeekBoard({ weekStart, days, tasks, unscheduledFooter }: WeekBoardProps) {
  const placeTask = useTaskStore((s) => s.placeTask);
  const selectedId = useTaskStore((s) => s.selectedTaskId);
  const openAddTask = useUiStore((s) => s.openAddTask);
  const today = todayKey();
  const calendar = useWorkCalendar();
  const offLabel = (day: DateKey) => {
    const reason = dayOff(day, calendar);
    if (reason === 'weekend') return { label: 'Day off', leave: false };
    if (reason === 'leave') {
      const leave = leaveOn(day, calendar.leaves) as Leave | undefined;
      return { label: leave ? LEAVE_KIND_LABEL[leave.kind] : 'Leave', leave: true };
    }
    return null;
  };

  const fromData = useMemo(() => buildBoard(tasks, days), [tasks, days]);
  const [board, setBoard] = useState<Board>(fromData);
  const [activeId, setActiveId] = useState<string | null>(null);
  const dragging = useRef(false);

  // Follow fresh data, except mid-drag (the board holds the in-progress order).
  useEffect(() => {
    if (!dragging.current) setBoard(fromData);
  }, [fromData]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Hold, then drag: a plain swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findColumn = (id: string, current: Board = board): ColumnId | null => {
    if (id in current) return id;
    return Object.keys(current).find((column) => current[column].some((t) => t.id === id)) ?? null;
  };

  const activeTask = activeId ? tasks.find((t) => t.id === activeId) : undefined;

  const onDragStart = ({ active }: DragStartEvent) => {
    dragging.current = true;
    setActiveId(String(active.id));
  };

  // Moving into another column happens while dragging so the drop position is visible.
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    setBoard((current) => {
      const from = findColumn(String(active.id), current);
      const to = findColumn(String(over.id), current);
      if (!from || !to || from === to) return current;
      const moving = current[from].find((t) => t.id === active.id);
      if (!moving) return current;
      const target = current[to];
      const overIndex = target.findIndex((t) => t.id === over.id);
      const insertAt = overIndex === -1 ? target.length : overIndex;
      return {
        ...current,
        [from]: current[from].filter((t) => t.id !== active.id),
        [to]: [...target.slice(0, insertAt), moving, ...target.slice(insertAt)],
      };
    });
  };

  const finish = () => {
    dragging.current = false;
    setActiveId(null);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    const column = findColumn(id);
    const task = tasks.find((t) => t.id === id);
    if (!over || !column || !task) {
      finish();
      setBoard(fromData);
      return;
    }
    let ordered = board[column];
    const overColumn = findColumn(String(over.id));
    if (overColumn === column) {
      const oldIndex = ordered.findIndex((t) => t.id === id);
      const newIndex = ordered.findIndex((t) => t.id === over.id);
      if (newIndex !== -1 && oldIndex !== newIndex) ordered = arrayMove(ordered, oldIndex, newIndex);
    }
    setBoard((current) => ({ ...current, [column]: ordered }));
    finish();
    const placement = dropPlacement(task, column, ordered, weekStart);
    if (placement) void placeTask(id, placement.taskDate, placement.weekStart, placement.sortOrder);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        finish();
        setBoard(fromData);
      }}
    >
      <div className="flex items-start gap-2.5 pb-3 max-md:flex-col md:overflow-x-auto">
        <Column
          id={UNSCHEDULED}
          title="Unscheduled"
          subtitle="This week, no day yet"
          tasks={board[UNSCHEDULED] ?? []}
          weekStart={weekStart}
          isToday={false}
          selectedId={selectedId}
          onAdd={() => openAddTask(null, weekStart)}
          footer={unscheduledFooter}
        />
        {days.map((day) => (
          <Column
            key={day}
            id={day}
            title={format(fromDateKey(day), 'EEEE')}
            subtitle={formatDayMonth(day)}
            tasks={board[day] ?? []}
            weekStart={weekStart}
            isToday={day === today}
            selectedId={selectedId}
            onAdd={() => openAddTask(day)}
            off={offLabel(day)}
          />
        ))}
      </div>
      <DragOverlay>{activeTask ? <TaskCardBody task={activeTask} weekStart={weekStart} dragging /> : null}</DragOverlay>
    </DndContext>
  );
}
