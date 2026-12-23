import { Bell, CheckCircle2, Circle, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PriorityChip } from '@/components/PriorityChip';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { Segmented, ruledList } from '@/components/ui/page';
import { getRepositories } from '@/data';
import { describeRepeat, typeLabel } from '@/domain/reminders';
import { formatDayMonth, formatDayShort, todayKey } from '@/domain/time';
import { PRIORITIES, type Priority, type Reminder, type Task } from '@/domain/types';
import { PRIORITY_LABEL } from '@/domain/tasks';
import { cn } from '@/lib/utils';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';

type Kind = 'all' | 'tasks' | 'reminders';
type Status = 'any' | 'open' | 'done';

const LIMIT = 50;

const reminderMatches = (r: Reminder, needle: string, typeName: string) =>
  [r.title, r.notes, typeName].some((f) => f.toLowerCase().includes(needle));

/** Search across tasks and reminders. Opened from the sidebar or with ⌘K / Ctrl+K. */
export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const reminders = useReminderStore((s) => s.reminders);
  const types = useReminderStore((s) => s.types);
  const navigate = useUiStore((s) => s.navigate);
  const focusReminder = useUiStore((s) => s.focusReminder);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [status, setStatus] = useState<Status>('any');
  const [priority, setPriority] = useState<Priority | 'any'>('any');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState<string | null>(null);

  const needle = query.trim().toLowerCase();

  useEffect(() => {
    if (!open) return;
    if (!needle || kind === 'reminders') {
      setTasks([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      getRepositories()
        .then((repos) => repos.tasks.search(needle, LIMIT))
        .then((found) => !cancelled && (setTasks(found), setError(null)))
        .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [needle, kind, open]);

  const taskResults = useMemo(
    () =>
      tasks.filter(
        (t) =>
          (status === 'any' || (status === 'done') === (t.status === 'completed')) &&
          (priority === 'any' || t.priority === priority),
      ),
    [tasks, status, priority],
  );

  const reminderResults = useMemo(() => {
    if (!needle || kind === 'tasks' || priority !== 'any') return [];
    return reminders
      .filter((r) => reminderMatches(r, needle, typeLabel(r.type, types)))
      .filter((r) => {
        const finished = r.status === 'replied' || r.status === 'done';
        return status === 'any' || (status === 'done') === finished;
      })
      .slice(0, LIMIT);
  }, [reminders, types, needle, kind, status, priority]);

  const close = () => onOpenChange(false);

  const openTask = (task: Task) => {
    const store = useTaskStore.getState();
    if (task.taskDate) {
      void store.setDate(task.taskDate).then(() => store.select(task.id));
      navigate('daily');
    } else {
      navigate('weekly');
      // Select after the screen switch, so the previous screen's cleanup does not clear it.
      window.setTimeout(() => store.select(task.id), 50);
    }
    close();
  };

  const openReminder = (reminder: Reminder) => {
    focusReminder(reminder.id);
    navigate('reminders');
    close();
  };

  const today = todayKey();
  const nothing = needle && taskResults.length === 0 && reminderResults.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Search" className="w-[min(720px,94vw)] gap-4">
        <div className="relative">
          <Search size={16} className="absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input
            autoFocus
            type="search"
            aria-label="Search tasks and reminders"
            placeholder="Search titles, descriptions, notes, categories…"
            className="h-11 pl-10 text-[15px]"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              if (taskResults[0]) openTask(taskResults[0]);
              else if (reminderResults[0]) openReminder(reminderResults[0]);
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Segmented<Kind>
            label="Show"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'Everything' },
              { value: 'tasks', label: 'Tasks' },
              { value: 'reminders', label: 'Reminders' },
            ]}
          />
          <Segmented<Status>
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'any', label: 'Any status' },
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Done' },
            ]}
          />
          <select
            aria-label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value as Priority | 'any')}
            className="h-8 cursor-pointer rounded-[7px] border border-line bg-panel px-2 text-[13px] font-medium text-text hover:border-line-strong"
          >
            <option value="any">Any priority</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </div>

        {error ? <p className="m-0 text-[13px] text-urg">{error}</p> : null}

        <div className="flex max-h-[52vh] min-h-[120px] flex-col gap-6 overflow-y-auto">
          {!needle ? <p className="m-0 border-t border-line-strong pt-4 text-[13px] text-muted">Type to search. Press Enter to open the first result.</p> : null}
          {nothing ? <p className="m-0 border-t border-line-strong pt-4 text-[13px] text-muted">Nothing found for “{query.trim()}”.</p> : null}

          {taskResults.length > 0 ? (
            <section aria-label="Tasks">
              <h3 className="m-0 mb-2 flex items-baseline gap-2 font-display text-[15px] font-semibold tracking-[-0.01em]">
                Tasks <span className="font-mono text-[13px] font-normal text-muted tabular-nums">{taskResults.length}</span>
              </h3>
              <ul className={ruledList}>
                {taskResults.map((task) => (
                  <li key={task.id} className="border-b border-line">
                    <button
                      type="button"
                      onClick={() => openTask(task)}
                      className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-1.5 py-2.5 text-left text-text transition-colors hover:bg-raised"
                    >
                      {task.status === 'completed' ? (
                        <CheckCircle2 size={15} className="shrink-0 text-signal-ink" aria-label="Done" />
                      ) : (
                        <Circle size={15} className="shrink-0 text-muted" aria-label="Open" />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={cn('truncate text-[15px] font-medium', task.status === 'completed' && 'text-muted line-through decoration-line-strong')}>
                          {task.title}
                        </span>
                        <span className="truncate text-[13px] text-muted">
                          {[
                            task.taskDate
                              ? task.taskDate === today
                                ? 'Today'
                                : formatDayShort(task.taskDate)
                              : `Unscheduled, week of ${formatDayMonth(task.weekStart)}`,
                            task.category,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <PriorityChip priority={task.priority} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {reminderResults.length > 0 ? (
            <section aria-label="Reminders">
              <h3 className="m-0 mb-2 flex items-baseline gap-2 font-display text-[15px] font-semibold tracking-[-0.01em]">
                Reminders <span className="font-mono text-[13px] font-normal text-muted tabular-nums">{reminderResults.length}</span>
              </h3>
              <ul className={ruledList}>
                {reminderResults.map((reminder) => (
                  <li key={reminder.id} className="border-b border-line">
                    <button
                      type="button"
                      onClick={() => openReminder(reminder)}
                      className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-1.5 py-2.5 text-left text-text transition-colors hover:bg-raised"
                    >
                      <Bell size={15} className="shrink-0 text-muted" aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[15px] font-medium">{reminder.title}</span>
                        <span className="truncate text-[13px] text-muted">
                          {typeLabel(reminder.type, types)} ·{' '}
                          {reminder.status === 'replied'
                            ? 'Got a reply'
                            : reminder.status === 'done'
                              ? 'Done'
                              : reminder.status === 'paused'
                                ? 'Paused'
                                : `Due ${formatDayShort(reminder.nextDueDate)}`}{' '}
                          · {describeRepeat(reminder)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
