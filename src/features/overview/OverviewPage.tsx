import { format } from 'date-fns';
import type { ReactNode } from 'react';
import { ArrowRight, Bot, Briefcase, House, Timer, type LucideIcon } from 'lucide-react';
import { SourceTag } from '@/components/SourceTag';
import { DueBadge, Tag } from '@/components/Tag';
import { PageError, PageHeader, PageShell, SectionHead, TextLink } from '@/components/ui/page';
import { typeColor, typeLabel } from '@/domain/reminders';
import { formatDayShort, formatLongDate, formatMinutes, formatStartTime, fromDateKey } from '@/domain/time';
import type { WorkspaceId } from '@/domain/workspaces';
import { cn } from '@/lib/utils';
import { useUiStore, type Route } from '@/stores/uiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useOverviewData, type OverviewData, type SpaceSummary } from './useOverviewData';

export const SPACE_ICONS: Record<WorkspaceId, LucideIcon> = { office: Briefcase, personal: House, agents: Bot };

/** Switches to a workspace and opens one of its screens. */
function useOpenSpace() {
  const switchTo = useWorkspaceStore((s) => s.switchTo);
  const navigate = useUiStore((s) => s.navigate);
  const focusReminder = useUiStore((s) => s.focusReminder);
  return async (id: WorkspaceId, route: Route = 'dashboard', reminderId?: string) => {
    await switchTo(id);
    if (reminderId) focusReminder(reminderId);
    navigate(route);
  };
}

function SpaceName({ id, label, className }: { id: WorkspaceId; label: string; className?: string }) {
  const Icon = SPACE_ICONS[id];
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
      {label}
    </span>
  );
}

/** Every space added up: one strip of figures. */
function Totals({ spaces }: { spaces: SpaceSummary[] }) {
  const sum = (pick: (s: SpaceSummary) => number) => spaces.reduce((n, s) => n + pick(s), 0);
  const done = sum((s) => s.today.completed);
  const total = sum((s) => s.today.total);
  const overdue = sum((s) => s.overdue.length);
  const due = sum((s) => s.dueReminders.length);
  const timers = sum((s) => s.runningTimers.length);
  const items: { label: string; value: ReactNode; urg?: boolean }[] = [
    { label: 'Done today', value: <>{done}<span className="ml-1 text-[15px] font-normal text-muted">of {total}</span></> },
    { label: 'Pending', value: sum((s) => s.today.pending) },
    { label: 'Overdue', value: overdue, urg: overdue > 0 },
    { label: 'Reminders due', value: due, urg: due > 0 },
    { label: 'Logged today', value: formatMinutes(sum((s) => s.today.actualMinutes)) },
    { label: 'Timers running', value: timers },
  ];
  return (
    <dl aria-label="All spaces today" className="m-0 grid grid-cols-3 gap-y-4 border-y border-line py-4 xl:grid-cols-6">
      {items.map((item, i) => (
        <div key={item.label} className={cn('flex flex-col gap-1 border-line px-5', i % 3 === 0 ? 'pl-0' : 'border-l', i > 0 && 'xl:border-l xl:pl-5')}>
          <dt className="text-[13px] text-muted">{item.label}</dt>
          <dd className={cn('m-0 font-display text-2xl font-semibold tabular-nums', item.urg && 'text-urg')}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function MiniWeek({ week, today }: { week: SpaceSummary['week']; today: string }) {
  const max = Math.max(1, ...week.map((d) => d.planned));
  const AREA = 32;
  return (
    <div
      role="img"
      aria-label={week.map((d) => `${format(fromDateKey(d.date), 'EEEE')}: ${d.completed} of ${d.planned}`).join(', ')}
      className="grid grid-cols-7 gap-1.5"
    >
      {week.map((day) => {
        const h = day.planned === 0 ? 2 : Math.max(5, Math.round((day.planned / max) * AREA));
        const isToday = day.date === today;
        return (
          <div key={day.date} className="flex min-w-0 flex-col items-stretch gap-1">
            <div className="flex items-end" style={{ height: AREA }}>
              <div className={cn('flex w-full flex-col justify-end overflow-hidden rounded-[3px]', isToday ? 'bg-line-strong' : 'bg-line')} style={{ height: h }}>
                <div className="w-full bg-signal" style={{ height: `${day.planned ? (day.completed / day.planned) * 100 : 0}%` }} />
              </div>
            </div>
            <span className={cn('text-center text-[11px]', isToday ? 'font-semibold text-text' : 'text-muted')}>
              {format(fromDateKey(day.date), 'EEEEE')}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Yesterday in one space: the end-of-day note, then what got done. */
function LeftOff({ yesterday }: { yesterday: SpaceSummary['yesterday'] }) {
  const { note, stats, notFinished } = yesterday;
  const hasActivity = stats.total > 0;
  return (
    <div className="mt-5 rounded-[8px] bg-raised p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="m-0 text-[13px] font-medium">Where you left off</h3>
        <time dateTime={yesterday.date} className="text-[12px] text-muted">
          Yesterday, {formatDayShort(yesterday.date)}
        </time>
      </div>
      {note ? (
        <p className="m-0 mt-2 line-clamp-3 text-[14px] leading-[1.5] whitespace-pre-line" title={note}>
          {note}
        </p>
      ) : (
        <p className="m-0 mt-2 text-[13px] text-muted">{hasActivity ? 'No end-of-day note.' : 'No note and no tasks yesterday.'}</p>
      )}
      {hasActivity ? (
        <dl className="m-0 mt-2.5 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 border-t border-line pt-2.5 text-[13px]">
          <dt className="text-muted">Completed</dt>
          <dd className="m-0">
            {stats.completed} of {stats.total} · {formatMinutes(stats.actualMinutes)} logged
          </dd>
          {notFinished.length > 0 ? (
            <>
              <dt className="text-muted">Not finished</dt>
              <dd className="m-0 truncate" title={notFinished.join(', ')}>
                {notFinished.join(', ')}
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}

/** One space at a glance, with a way in. */
function SpaceCard({ space, today, open }: { space: SpaceSummary; today: string; open: ReturnType<typeof useOpenSpace> }) {
  const { today: stats } = space;
  const figures = [
    { label: 'Pending', value: stats.pending },
    { label: 'Overdue', value: space.overdue.length, urg: space.overdue.length > 0 },
    { label: 'Due', value: space.dueReminders.length, urg: space.dueReminders.length > 0 },
    { label: 'Logged', value: formatMinutes(stats.actualMinutes) },
  ];
  return (
    <section aria-label={space.label} className="flex min-w-0 flex-col rounded-[8px] bg-panel p-6 shadow-sheet">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">
          <SpaceName id={space.id} label={space.label} className="gap-2" />
        </h2>
        <TextLink onClick={() => void open(space.id)}>
          Open <ArrowRight size={13} className="ml-1" aria-hidden="true" />
        </TextLink>
      </div>

      <p className="m-0 mt-4 flex flex-wrap items-baseline gap-x-2">
        <span className="font-display text-[44px] leading-[0.9] font-semibold tracking-[-0.04em]">{stats.completed}</span>
        <span className="text-[15px] text-muted">of {stats.total} done today</span>
      </p>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-signal" style={{ width: `${stats.percent}%` }} />
      </div>

      <dl className="m-0 mt-5 grid grid-cols-4 border-t border-line pt-3">
        {figures.map((f, i) => (
          <div key={f.label} className={cn('flex min-w-0 flex-col gap-0.5', i > 0 && 'border-l border-line pl-3')}>
            <dt className="text-[12px] text-muted">{f.label}</dt>
            <dd className={cn('m-0 font-display text-lg font-semibold tabular-nums', f.urg && 'text-urg')}>{f.value}</dd>
          </div>
        ))}
      </dl>

      <LeftOff yesterday={space.yesterday} />

      {space.runningTimers.length > 0 ? (
        <p className="m-0 mt-4 flex items-center gap-2 rounded-[6px] bg-raised px-3 py-2 text-[13px]">
          <Timer size={14} className="shrink-0 text-signal-ink" aria-hidden="true" />
          <span className="truncate">
            Timer running: <span className="font-medium">{space.runningTimers[0].title}</span>
          </span>
        </p>
      ) : null}

      <div className="mt-5 flex-1">
        <h3 className="m-0 text-[13px] font-medium text-muted">Up next</h3>
        {space.upNext.length > 0 ? (
          <ol className="m-0 mt-1.5 list-none p-0">
            {space.upNext.map((task) => (
              <li key={task.id} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-baseline gap-3 border-b border-line py-2 last:border-b-0">
                <span className="font-mono text-[12px] text-muted tabular-nums">{task.startTime ? formatStartTime(task.startTime) : 'Any time'}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="truncate text-[14px]">{task.title}</span>
                  <SourceTag task={task} />
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="m-0 mt-1.5 text-[14px] text-muted">
            {stats.total === 0 ? 'Nothing planned today.' : 'Everything for today is done.'}
          </p>
        )}
      </div>

      <div className="mt-5 border-t border-line pt-3">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="m-0 text-[13px] font-medium text-muted">This week</h3>
          <span className="font-mono text-[12px] text-muted tabular-nums">
            {space.week.reduce((n, d) => n + d.completed, 0)}/{space.week.reduce((n, d) => n + d.planned, 0)}
          </span>
        </div>
        <MiniWeek week={space.week} today={today} />
      </div>
    </section>
  );
}

/** Overdue tasks and due reminders from every space, in one list. */
function NeedsAttention({ data, open }: { data: OverviewData; open: ReturnType<typeof useOpenSpace> }) {
  const rows = data.spaces.flatMap((space) => [
    ...space.overdue.map((task) => ({
      key: `t-${task.id}`,
      space,
      title: task.title,
      sort: task.taskDate ?? '',
      meta: (
        <>
          <DueBadge tone="overdue">Overdue · {formatDayShort(task.taskDate ?? data.today)}</DueBadge>
          <SourceTag task={task} />
        </>
      ),
      go: () => void open(space.id, 'daily'),
      action: 'Open task',
    })),
    ...space.dueReminders.map((r) => ({
      key: `r-${r.id}`,
      space,
      title: r.title,
      sort: r.nextDueDate,
      meta: (
        <>
          <Tag color={typeColor(r.type, space.reminderTypes)}>{typeLabel(r.type, space.reminderTypes)}</Tag>
          <DueBadge tone={r.nextDueDate < data.today ? 'overdue' : 'today'}>
            {r.nextDueDate < data.today ? `Since ${formatDayShort(r.nextDueDate)}` : `Today${r.dueTime ? ` ${formatStartTime(r.dueTime)}` : ''}`}
          </DueBadge>
        </>
      ),
      go: () => void open(space.id, 'reminders', r.id),
      action: 'Open reminder',
    })),
  ]).sort((a, b) => a.sort.localeCompare(b.sort));

  return (
    <section aria-labelledby="attention-head" className="flex flex-col gap-2.5">
      <SectionHead id="attention-head" title="Needs attention" aside={rows.length > 0 ? `${rows.length} across all spaces` : undefined} />
      {rows.length > 0 ? (
        <ul className="m-0 list-none border-t border-line-strong p-0">
          {rows.map((row) => (
            <li key={row.key} className="grid grid-cols-[7.5rem_minmax(0,1fr)_auto] items-center gap-4 max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-y-1 max-md:[&>:first-child]:col-span-2 border-b border-line py-2.5">
              <SpaceName id={row.space.id} label={row.space.label} className="text-[13px] text-muted" />
              <div className="flex min-w-0 flex-col gap-1">
                <span className="truncate text-[15px] font-medium">{row.title}</span>
                <span className="flex flex-wrap items-center gap-1.5">{row.meta}</span>
              </div>
              <TextLink onClick={row.go}>{row.action}</TextLink>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 border-t border-line-strong pt-4 text-muted">Nothing overdue and no reminders due in any space.</p>
      )}
    </section>
  );
}

/** All spaces: Office, Personal and Agents side by side, read-only. */
export function OverviewPage() {
  const { data, error } = useOverviewData();
  const open = useOpenSpace();
  return (
    <PageShell>
      <PageHeader eyebrow={formatLongDate(new Date())} title="All spaces" />
      {error ? <PageError>Could not load every space: {error}</PageError> : null}
      {data ? (
        <>
          <Totals spaces={data.spaces} />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {data.spaces.map((space) => (
              <SpaceCard key={space.id} space={space} today={data.today} open={open} />
            ))}
          </div>
          <NeedsAttention data={data} open={open} />
        </>
      ) : null}
    </PageShell>
  );
}
