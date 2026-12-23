import { format } from 'date-fns';
import { BellPlus, Plus } from 'lucide-react';
import { PriorityChip } from '@/components/PriorityChip';
import { Button } from '@/components/ui/button';
import { greetingFor } from '@/domain/tasks';
import { formatDayShort, formatLongDate, formatMinutes, formatStartTime, fromDateKey } from '@/domain/time';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';
import { ThemeToggle } from '@/components/ThemeToggle';
import { DayOffNote } from '@/components/DayOffNote';
import { UpcomingReminders } from './UpcomingReminders';
import { useDashboardData, type DashboardData } from './useDashboardData';

/** The signature: yesterday's note handed over on a cotton sheet, with what got done. */
function LeftOff({ yesterday }: { yesterday: DashboardData['yesterday'] }) {
  const hasActivity = yesterday.stats.total > 0;
  if (!yesterday.note && !hasActivity) return null;
  return (
    <section aria-label="Where you left off" className="rounded-[8px] bg-panel p-8 shadow-sheet">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">Where you left off</h2>
        <time dateTime={yesterday.date} className="text-[13px] text-muted">
          Yesterday, {formatDayShort(yesterday.date)}
        </time>
      </div>
      {yesterday.note ? (
        <p className="m-0 mt-4 max-w-[62ch] text-[17px] leading-[1.6] text-pretty whitespace-pre-line">{yesterday.note}</p>
      ) : (
        <p className="m-0 mt-4 text-[15px] text-muted">No end-of-day note was written yesterday.</p>
      )}
      {hasActivity ? (
        <dl
          aria-label="Yesterday at a glance"
          className="m-0 mt-6 grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 border-t border-line pt-5 text-[14px]"
        >
          <dt className="text-muted">Completed</dt>
          <dd className="m-0">
            {yesterday.stats.completed} of {yesterday.stats.total} tasks
          </dd>
          <dt className="text-muted">Logged</dt>
          <dd className="m-0 tabular-nums">{formatMinutes(yesterday.stats.actualMinutes)}</dd>
          {yesterday.completedTitles.length > 0 ? (
            <>
              <dt className="text-muted">Done</dt>
              <dd className="m-0">{yesterday.completedTitles.join(', ')}</dd>
            </>
          ) : null}
          {yesterday.carriedOverTitles.length > 0 ? (
            <>
              <dt className="text-muted">Not finished</dt>
              <dd className="m-0">{yesterday.carriedOverTitles.join(', ')}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}

/** Today's count: one figure that answers "how far am I", the rest on hairlines. */
function TodayCount({
  stats,
  overdueCount,
  week,
  today,
}: {
  stats: DashboardData['todayStats'];
  overdueCount: number;
  week: DashboardData['week'];
  today: string;
}) {
  const hoursShare =
    stats.estimatedMinutes === 0 ? 0 : Math.min(100, (stats.actualMinutes / stats.estimatedMinutes) * 100);
  return (
    <section aria-label="Today's progress" className="rounded-[8px] bg-panel p-7 shadow-sheet">
      <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">Today’s progress</h2>
      <div className="mt-5">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2.5">
          <span className="font-display text-[56px] leading-[0.9] font-semibold tracking-[-0.04em] text-text">
            {stats.completed}
          </span>
          <span className="text-[17px] text-muted">of {stats.total} done</span>
          <span className="font-mono text-[14px] text-muted tabular-nums">({stats.percent}%)</span>
        </p>
      </div>

      <dl className="m-0 mt-6 grid grid-cols-3 border-t border-line pt-4">
        <div className="flex flex-col gap-1 pr-4">
          <dt className="text-[13px] text-muted">Today’s tasks</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">{stats.total}</dd>
        </div>
        <div className="flex flex-col gap-1 border-l border-line px-4">
          <dt className="text-[13px] text-muted">Pending</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">{stats.pending}</dd>
        </div>
        <div className="flex flex-col gap-1 border-l border-line pl-4">
          <dt className="text-[13px] text-muted">Overdue</dt>
          <dd className={cn('m-0 font-display text-2xl font-semibold tabular-nums', overdueCount > 0 && 'text-urg')}>
            {overdueCount}
          </dd>
        </div>
      </dl>

      <div className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[13px] text-muted">Hours logged today</span>
          <span className="text-[13px] text-muted">
            <span className="font-display text-xl font-semibold text-text tabular-nums">{formatMinutes(stats.actualMinutes)}</span>{' '}
            of {formatMinutes(stats.estimatedMinutes)} estimated
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-accent" style={{ width: `${hoursShare}%` }} />
        </div>
      </div>

      <WeekStrip week={week} today={today} />
    </section>
  );
}

/** Up next as a ruled timetable: the start time in its own column, then the task. */
function UpNext({
  tasks,
  todayTotal,
  goToToday,
}: {
  tasks: DashboardData['upNext'];
  todayTotal: number;
  goToToday: () => void;
}) {
  return (
    <section aria-label="Up next">
      <div className="flex min-h-[30px] items-center justify-between gap-3">
        <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">Up next</h2>
        <button
          type="button"
          onClick={goToToday}
          className="-my-1.5 inline-flex min-h-9 shrink-0 cursor-pointer whitespace-nowrap items-center rounded-[6px] border-0 bg-transparent px-2 text-[13px] font-medium text-text underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-signal-ink active:translate-y-px"
        >
          Daily Tasks
        </button>
      </div>
      {tasks.length > 0 ? (
        <ol className="m-0 mt-2.5 list-none border-t border-line-strong p-0">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-4 max-md:grid-cols-[4.5rem_minmax(0,1fr)_auto] max-md:gap-2.5 border-b border-line py-2.5"
            >
              <span className="font-mono text-[13px] text-muted tabular-nums">{formatStartTime(task.startTime)}</span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[15px] font-medium">{task.title}</span>
                <span className="text-[13px] text-muted">{formatMinutes(task.estimatedMinutes)} estimated</span>
              </div>
              <PriorityChip priority={task.priority} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 mt-2.5 border-t border-line-strong pt-4 text-muted">
          {todayTotal === 0 ? 'Nothing planned yet. Add your tasks for today.' : 'Everything for today is done.'}
        </p>
      )}
    </section>
  );
}

/** The week as one strip: planned height per day, the completed share pressed in coral. */
function WeekStrip({ week, today }: { week: DashboardData['week']; today: string }) {
  const max = Math.max(1, ...week.map((d) => d.planned));
  const BAR_AREA = 56;
  return (
    <section aria-label="This week" className="mt-6 border-t border-line pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 font-display text-[15px] font-semibold tracking-[-0.01em]">This week</h3>
        <span className="text-[13px] text-muted">Completed / planned</span>
      </div>
      <div
        role="img"
        aria-label={week.map((d) => `${format(fromDateKey(d.date), 'EEEE')}: ${d.completed} of ${d.planned}`).join(', ')}
        className="mt-3 grid grid-cols-7 gap-2"
      >
        {week.map((day) => {
          const plannedHeight = day.planned === 0 ? 2 : Math.max(6, Math.round((day.planned / max) * BAR_AREA));
          const completedShare = day.planned === 0 ? 0 : (day.completed / day.planned) * 100;
          const isToday = day.date === today;
          return (
            <div key={day.date} className="flex min-w-0 flex-col gap-2">
              <div className="flex items-end" style={{ height: BAR_AREA }}>
                <div
                  className={cn('flex w-full flex-col justify-end overflow-hidden rounded-[4px]', isToday ? 'bg-line-strong' : 'bg-line')}
                  style={{ height: plannedHeight }}
                >
                  <div className="w-full bg-signal" style={{ height: `${completedShare}%` }} />
                </div>
              </div>
              <div className="flex flex-col">
                <span className={cn('text-[13px]', isToday ? 'font-semibold text-text' : 'text-muted')}>
                  {format(fromDateKey(day.date), 'EEE')}
                </span>
                <span className="font-mono text-[12px] text-muted tabular-nums">
                  {day.completed}/{day.planned}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-hidden="true" className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="h-56 rounded-[8px] bg-side" />
      <div className="h-56 rounded-[8px] bg-side" />
      <div className="h-40 rounded-[8px] bg-side" />
      <div className="h-40 rounded-[8px] bg-side" />
    </div>
  );
}

export function DashboardPage() {
  const { data, error } = useDashboardData();
  const displayName = useSettingsStore((s) => s.displayName);
  const openAddTask = useUiStore((s) => s.openAddTask);
  const openAddReminder = useUiStore((s) => s.openAddReminder);
  const navigate = useUiStore((s) => s.navigate);
  const setDate = useTaskStore((s) => s.setDate);
  const now = new Date();

  const goToToday = () => {
    if (data) void setDate(data.today);
    navigate('daily');
  };

  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="flex flex-wrap items-center gap-2 text-[14px] text-muted">
            {formatLongDate(now)}
            <DayOffNote date={data?.today ?? format(now, 'yyyy-MM-dd')} />
          </span>
          <h1 className="m-0 font-display text-[34px] leading-[1.05] font-semibold tracking-[-0.03em] [overflow-wrap:break-word]">
            {greetingFor(now)}
            {displayName ? `, ${displayName}` : ''}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => openAddReminder(data?.today ?? format(now, 'yyyy-MM-dd'))}>
            <BellPlus size={15} aria-hidden="true" />
            Add reminder
          </Button>
          <Button variant="primary" onClick={() => openAddTask(data?.today ?? format(now, 'yyyy-MM-dd'))}>
            <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
            Add task
          </Button>
          <span aria-hidden="true" className="mx-1 h-5 w-px self-center bg-line max-md:hidden" />
          <ThemeToggle />
        </div>
      </header>

      {error ? (
        <p role="alert" className="m-0 rounded-[8px] bg-urg-bg px-4 py-3 text-urg">
          The dashboard could not load: {error}
        </p>
      ) : null}

      {data ? (
        <>
          <div className="grid grid-cols-1 items-start gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <div className="flex min-w-0 flex-col gap-10">
              <LeftOff yesterday={data.yesterday} />
              <UpNext tasks={data.upNext} todayTotal={data.todayStats.total} goToToday={goToToday} />
            </div>
            <div className="flex min-w-0 flex-col gap-8">
              <TodayCount stats={data.todayStats} overdueCount={data.overdueCount} week={data.week} today={data.today} />
              <section aria-label="Upcoming reminders" className="flex flex-col gap-2.5">
                <UpcomingReminders />
              </section>
            </div>
          </div>
        </>
      ) : !error ? (
        <>
          <p role="status" className="sr-only">
            Loading…
          </p>
          <DashboardSkeleton />
        </>
      ) : null}
    </div>
  );
}
