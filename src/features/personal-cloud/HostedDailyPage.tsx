import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { PageHeader, PageShell, SectionHead, Segmented, TextLink, ruledList } from '@/components/ui/page';
import { formatDayMonth, formatDayShort, formatLongDate, shiftDateKey, todayKey } from '@/domain/time';
import { cn } from '@/lib/utils';
import { TaskRowView } from '@/features/daily/TaskRowView';
import {
  createIntent,
  dayView,
  draftOf,
  emptyDraft,
  PilotConflict,
  PilotInputError,
  validateDraft,
  type DayFilter,
  type Draft,
  type PilotTask,
} from './model';
import type { PilotRepository } from './repository';

const FILTERS: { value: DayFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
];

function dayTitle(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === shiftDateKey(today, -1)) return 'Yesterday';
  if (date === shiftDateKey(today, 1)) return 'Tomorrow';
  return formatDayShort(date);
}

/** Title, date and notes: the fields the cloud task has. Same controls as the desktop task form. */
function HostedTaskFields({ draft, onChange, disabled, autoFocus }: {
  draft: Draft;
  onChange: (next: Draft) => void;
  disabled: boolean;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Field label="Task title">
        <Input
          value={draft.title}
          maxLength={160}
          required
          autoFocus={autoFocus}
          disabled={disabled}
          placeholder="What do you need to do?"
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
        />
      </Field>
      <Field label="Date (empty = no date)">
        <Input type="date" value={draft.dueOn} disabled={disabled} onChange={(e) => onChange({ ...draft, dueOn: e.target.value })} />
      </Field>
      <Field label="Notes">
        <Textarea
          rows={3}
          maxLength={2000}
          value={draft.note}
          disabled={disabled}
          placeholder="Anything to remember"
          onChange={(e) => onChange({ ...draft, note: e.target.value })}
        />
      </Field>
    </div>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">{children}</p>;
}

/**
 * Daily Tasks for the hosted Personal preview. Same layout and row as the desktop screen;
 * every read and write goes through the cloud adapter, and only what it stores is shown
 * (no priority, hours, timer, repeats, images or moving between spaces).
 */
export function HostedDailyPage({ repo, actions }: { repo: PilotRepository; actions?: ReactNode }) {
  const today = todayKey();
  const [selectedDate, setSelectedDate] = useState(today);
  const [filter, setFilter] = useState<DayFilter>('all');
  const [tasks, setTasks] = useState<PilotTask[] | null>(null);
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [writeStatus, setWriteStatus] = useState('');
  const [adding, setAdding] = useState<Draft | null>(null);
  const [addError, setAddError] = useState('');
  const [editing, setEditing] = useState<{ base: PilotTask; draft: Draft } | null>(null);
  const [editError, setEditError] = useState('');
  const lastIntent = useRef<{ id: string; signature: string } | undefined>(undefined);
  const inFlight = useRef(false);
  const readVersion = useRef(0);

  const reload = useCallback(async () => {
    const request = ++readVersion.current;
    try {
      const next = await repo.list();
      if (request !== readVersion.current) return;
      setTasks(next);
      setReadError('');
    } catch {
      if (request === readVersion.current) setReadError('Couldn’t load the latest tasks. Check your connection and refresh.');
    }
  }, [repo]);

  // Refresh on open, when the tab comes back, and every 15 s while visible.
  useEffect(() => {
    void reload();
    const onFocus = () => {
      if (!document.hidden) void reload();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = window.setInterval(onFocus, 15_000);
    return () => {
      readVersion.current++;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.clearInterval(timer);
    };
  }, [reload]);

  useEffect(() => {
    if (!writeStatus) return;
    const timer = window.setTimeout(() => setWriteStatus(''), 4000);
    return () => window.clearTimeout(timer);
  }, [writeStatus]);

  /** One write at a time. A conflict reloads so the newer version is on screen; drafts are kept on failure. */
  async function save(action: () => Promise<void>, success: string, showError: (message: string) => void): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setWriteError('');
    setAddError('');
    setEditError('');
    try {
      await action();
      await reload();
      setWriteStatus(success);
      return true;
    } catch (error) {
      if (error instanceof PilotConflict) {
        showError(error.message);
        await reload();
      } else {
        showError(error instanceof PilotInputError ? error.message : 'Couldn’t confirm the save. Nothing was lost; try again.');
      }
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const toggle = (task: PilotTask) =>
    void save(() => repo.update(task, draftOf(task), !task.completed).then(() => {}), task.completed ? 'Task reopened.' : 'Task completed.', setWriteError);

  const moveToToday = (task: PilotTask) =>
    void save(() => repo.update(task, { ...draftOf(task), dueOn: today }, task.completed).then(() => {}), 'Moved to today.', setWriteError);

  function submitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adding) return;
    const draft = adding;
    void save(
      async () => {
        // Retrying the same draft reuses its request ID, so a lost reply can't create a duplicate.
        lastIntent.current = createIntent(lastIntent.current, validateDraft(draft), () => crypto.randomUUID());
        await repo.create(lastIntent.current.id, draft);
        lastIntent.current = undefined;
        setAdding(null);
      },
      'Task added.',
      setAddError,
    );
  }

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const snapshot = editing;
    void save(
      async () => {
        await repo.update(snapshot.base, snapshot.draft, snapshot.base.completed);
        setEditing(null);
      },
      'Task updated.',
      setEditError,
    );
  }

  const view = useMemo(() => dayView(tasks ?? [], selectedDate, today, filter), [tasks, selectedDate, today, filter]);
  const isToday = selectedDate === today;
  const latestEdit = tasks?.find((task) => task.id === editing?.base.id);
  const editStale = Boolean(editing && latestEdit && latestEdit.revision !== editing.base.revision);
  const editGone = Boolean(editing && tasks && !latestEdit);

  const row = (task: PilotTask) => (
    <TaskRowView
      key={task.id}
      title={task.title}
      done={task.completed}
      selected={task.id === editing?.base.id}
      onOpen={() => {
        setEditError('');
        setEditing({ base: task, draft: draftOf(task) });
      }}
      onToggle={() => toggle(task)}
      toggleDisabled={busy}
      meta={task.note ? <span className="truncate">{task.note.split('\n')[0]}</span> : null}
    />
  );

  const openAdd = (dueOn: string) => {
    setAddError('');
    setAdding({ ...emptyDraft, dueOn });
  };

  return (
    <PageShell>
      <PageHeader
        themeToggle={false}
        eyebrow={<>{formatLongDate(selectedDate)} · Personal</>}
        title={dayTitle(selectedDate, today)}
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" aria-label="Previous day" onClick={() => setSelectedDate(shiftDateKey(selectedDate, -1))}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <TextLink disabled={isToday} onClick={() => setSelectedDate(today)}>
                Today
              </TextLink>
              <Button size="icon" variant="ghost" aria-label="Next day" onClick={() => setSelectedDate(shiftDateKey(selectedDate, 1))}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </div>
            <Button size="icon" variant="ghost" aria-label="Refresh" title="Refresh" disabled={busy} onClick={() => void reload()}>
              <RefreshCw size={15} aria-hidden="true" />
            </Button>
            <Button variant="primary" onClick={() => openAdd(selectedDate)}>
              <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
              Add task
            </Button>
            {actions}
          </>
        }
      />

      {readError ? <Problem>{readError}</Problem> : null}
      {writeError ? <Problem>{writeError}</Problem> : null}
      {writeStatus ? (
        <p role="status" className="m-0 rounded-[8px] bg-ok-bg px-3 py-2 text-[13px] text-ok">
          {writeStatus}
        </p>
      ) : null}

      <dl aria-label="This day at a glance" className="m-0 grid grid-cols-[auto_minmax(0,1fr)] border-y border-line py-4">
        <div className="flex flex-col gap-1 pr-6">
          <dt className="text-[13px] text-muted">Done</dt>
          <dd className="m-0 font-display text-2xl font-semibold tabular-nums">
            {view.completed}
            <span className="text-[15px] font-normal text-muted"> of {view.total}</span>
          </dd>
        </div>
        <div className="flex flex-col justify-end gap-2 border-l border-line pl-4">
          <dt className="flex items-baseline justify-between gap-3 text-[13px] text-muted">
            <span>Progress</span>
            <span className="font-mono tabular-nums">{view.percent}%</span>
          </dt>
          <dd className="m-0">
            <div
              role="progressbar"
              aria-label="Tasks completed"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={view.percent}
              className="h-1.5 overflow-hidden rounded-full bg-line"
            >
              <div className="h-full rounded-full bg-signal transition-[width] duration-300" style={{ width: `${view.percent}%` }} />
            </div>
          </dd>
        </div>
      </dl>

      <div className="flex min-w-0 flex-col gap-10">
        {view.overdue.length > 0 ? (
          <section aria-labelledby="overdue-head">
            <SectionHead
              id="overdue-head"
              title="Overdue"
              aside={
                <span className="font-medium text-urg">
                  {view.overdue.length} {view.overdue.length === 1 ? 'task' : 'tasks'} from earlier days
                </span>
              }
            />
            <ul className={cn(ruledList, 'mt-2.5 border-t-urg/60')}>
              {view.overdue.map((task) => (
                <li key={task.id} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-4 border-b border-line py-2.5">
                  <span className="font-mono text-[13px] text-urg tabular-nums">{formatDayMonth(task.dueOn)}</span>
                  <span className="truncate text-[15px] font-medium">{task.title}</span>
                  <Button size="sm" variant="soft" disabled={busy} onClick={() => moveToToday(task)}>
                    Move to today
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="tasks-head">
          <SectionHead
            id="tasks-head"
            title="Tasks"
            aside={view.total > 0 ? `${view.total} planned` : undefined}
            action={<Segmented label="Show" value={filter} options={FILTERS} onChange={setFilter} />}
          />
          {view.day.length > 0 ? (
            <ul className={cn(ruledList, 'mt-2.5')}>{view.day.map((task) => row(task))}</ul>
          ) : (
            <p className="m-0 mt-2.5 border-y border-t-line-strong border-b-line py-6 text-muted">
              {tasks === null
                ? readError
                  ? 'Tasks couldn’t be loaded.'
                  : 'Loading…'
                : view.total === 0
                  ? `Nothing planned for ${isToday ? 'today' : 'this day'} yet.`
                  : `No ${filter} tasks.`}
            </p>
          )}
          <button
            type="button"
            onClick={() => openAdd(selectedDate)}
            className="flex w-full cursor-pointer items-center gap-2.5 border-0 border-b border-line bg-transparent py-3 pl-1 text-left text-[14px] text-muted transition-colors hover:text-text"
          >
            <Plus size={15} aria-hidden="true" />
            Add a task for {isToday ? 'today' : 'this day'}
          </button>
        </section>

        {view.undated.length > 0 ? (
          <section aria-labelledby="undated-head">
            <SectionHead id="undated-head" title="No date" aside={`${view.undated.length} ${view.undated.length === 1 ? 'task' : 'tasks'}`} />
            <ul className={cn(ruledList, 'mt-2.5')}>{view.undated.map((task) => row(task))}</ul>
          </section>
        ) : null}
      </div>

      <Dialog open={adding !== null} onOpenChange={(open) => !open && !busy && setAdding(null)}>
        {adding ? (
          <DialogContent title="Add task">
            <form className="flex flex-col gap-4" onSubmit={submitAdd}>
              <HostedTaskFields draft={adding} onChange={setAdding} disabled={busy} autoFocus />
              {addError ? <Problem>{addError}</Problem> : null}
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button disabled={busy} onClick={() => setAdding(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={busy}>
                  {busy ? 'Adding…' : 'Add task'}
                </Button>
              </div>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && !busy && setEditing(null)}>
        {editing ? (
          <DialogContent title="Task details">
            <form className="flex flex-col gap-4" onSubmit={submitEdit}>
              {editStale && latestEdit ? (
                <div role="alert" className="flex flex-col gap-2 rounded-[8px] bg-warn-bg p-3">
                  <p className="m-0 text-[13px] text-warn">
                    This task changed on another device. Your draft is below. Loading the newer version replaces it.
                  </p>
                  <Button
                    size="sm"
                    className="self-start"
                    disabled={busy}
                    onClick={() => {
                      setEditError('');
                      setEditing({ base: latestEdit, draft: draftOf(latestEdit) });
                    }}
                  >
                    Load newer version
                  </Button>
                </div>
              ) : null}
              {editGone ? <Problem>This task is no longer available.</Problem> : null}
              <HostedTaskFields draft={editing.draft} onChange={(draft) => setEditing({ base: editing.base, draft })} disabled={busy} />
              {editError ? <Problem>{editError}</Problem> : null}
              <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                <Button disabled={busy} onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={busy || editStale || editGone}>
                  {busy ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </PageShell>
  );
}
