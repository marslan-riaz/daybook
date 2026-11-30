import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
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
        'flex items-start gap-2 rounded-[9px] border border-line bg-panel px-2 py-1.5 hover:border-line-strong',
        done && 'bg-transparent',
        dragging && 'shadow-lg ring-2 ring-accent',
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
          className={cn('line-clamp-2 text-[13px] leading-snug font-medium break-words', done && 'text-muted line-through')}
        >
          {task.title}
        </span>
        {done ||
        !(task.estimatedMinutes > 0 || task.seriesId || carried || task.priority === 'urgent' || task.priority === 'high') ? null : (
          <div className="flex items-center gap-1.5 text-[11px] text-muted">
            <span
              className={cn('h-1.5 w-1.5 shrink-0 rounded-full', PRIORITY_DOT[task.priority])}
              title={`${PRIORITY_LABEL[task.priority]} priority`}
              aria-label={`${PRIORITY_LABEL[task.priority]} priority`}
            />
            {task.priority === 'urgent' || task.priority === 'high' ? (
              <span className={task.priority === 'urgent' ? 'text-urg' : 'text-high'}>{PRIORITY_LABEL[task.priority]}</span>
            ) : null}
            {task.estimatedMinutes > 0 ? <span className="tabular-nums">{formatMinutes(task.estimatedMinutes)}</span> : null}
            {task.seriesId ? <Repeat size={10} aria-label="Repeats" /> : null}
            {carried ? <span className="truncate text-high">from {formatDayMonth(task.weekStart)}</span> : null}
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
      className={cn('list-none rounded-[10px]', isDragging && 'opacity-40', selected && 'ring-2 ring-atext')}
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
        'flex w-[220px] shrink-0 flex-col gap-1.5 rounded-[14px] border bg-side p-1.5',
        isToday ? 'border-accent' : 'border-line',
        off && !isToday && 'bg-bg',
      )}
    >
      <header className="flex items-start justify-between gap-2 px-1.5 pt-1">
        <div className="flex flex-col">
          <span className={cn('flex items-center gap-1.5 text-[13px] font-semibold', isToday && 'text-atext')}>
            {title}
            {isToday ? <span className="rounded-full bg-soft px-1.5 text-[10px] font-semibold text-atext">Today</span> : null}
            {off ? (
              <span
                className={cn(
                  'rounded-full px-1.5 text-[10px] font-semibold',
                  off.leave ? 'bg-warn-bg text-warn' : 'bg-raised text-muted',
                )}
              >
                {off.label}
              </span>
            ) : null}
          </span>
          <span className="text-[11px] text-muted">{subtitle}</span>
        </div>
        <span className="text-[11px] text-muted tabular-nums" title={`${pending.length} to do, ${formatMinutes(minutes)} estimated`}>
          {pending.length > 0 ? `${pending.length} · ${formatMinutes(minutes)}` : ''}
        </span>
      </header>
      <SortableContext id={id} items={visible.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul
          ref={setNodeRef}
          className={cn('m-0 flex min-h-10 flex-col gap-1 rounded-[10px] p-0 transition-colors', isOver && 'bg-soft')}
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
          className="flex cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left text-xs text-muted hover:bg-panel hover:text-text"
        >
          <CheckCheck size={13} className="text-ok" aria-hidden="true" />
          {showDone ? 'Hide done' : `${done.length} done`}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onAdd}
        className="flex cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left text-xs text-muted opacity-70 hover:bg-panel hover:text-atext hover:opacity-100"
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
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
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
      <div className="flex items-start gap-3 overflow-x-auto pb-3">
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
