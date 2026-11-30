import { Bell, CheckCircle2, Circle, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PriorityChip } from '@/components/PriorityChip';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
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

function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={
            value === o.value
              ? 'h-7 cursor-pointer rounded-full border border-accent bg-soft px-2.5 text-xs font-semibold text-atext'
              : 'h-7 cursor-pointer rounded-full border border-line bg-panel px-2.5 text-xs font-medium text-text hover:bg-raised'
          }
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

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
      <DialogContent title="Search" className="w-[min(720px,94vw)] gap-3">
        <div className="relative">
          <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input
            autoFocus
            type="search"
            aria-label="Search tasks and reminders"
            placeholder="Search titles, descriptions, notes, categories…"
            className="h-10 pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              if (taskResults[0]) openTask(taskResults[0]);
              else if (reminderResults[0]) openReminder(reminderResults[0]);
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Chips<Kind>
            label="Show"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'Everything' },
              { value: 'tasks', label: 'Tasks' },
              { value: 'reminders', label: 'Reminders' },
            ]}
          />
          <Chips<Status>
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
            className="h-7 rounded-full border border-line bg-panel px-2 text-xs font-medium text-text"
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

        <div className="flex max-h-[52vh] min-h-[120px] flex-col gap-3 overflow-y-auto">
          {!needle ? <p className="m-0 text-[13px] text-muted">Type to search. Press Enter to open the first result.</p> : null}
          {nothing ? <p className="m-0 text-[13px] text-muted">Nothing found for “{query.trim()}”.</p> : null}

          {taskResults.length > 0 ? (
            <section aria-label="Tasks">
              <h3 className="m-0 mb-1 text-xs font-semibold text-muted">Tasks · {taskResults.length}</h3>
              <ul className="m-0 list-none p-0">
                {taskResults.map((task) => (
                  <li key={task.id}>
                    <button
                      type="button"
                      onClick={() => openTask(task)}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 py-2 text-left hover:bg-raised"
                    >
                      {task.status === 'completed' ? (
                        <CheckCircle2 size={15} className="shrink-0 text-ok" aria-label="Done" />
                      ) : (
                        <Circle size={15} className="shrink-0 text-muted" aria-label="Open" />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={cn('truncate font-medium', task.status === 'completed' && 'text-muted line-through')}>
                          {task.title}
                        </span>
                        <span className="truncate text-xs text-muted">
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
              <h3 className="m-0 mb-1 text-xs font-semibold text-muted">Reminders · {reminderResults.length}</h3>
              <ul className="m-0 list-none p-0">
                {reminderResults.map((reminder) => (
                  <li key={reminder.id}>
                    <button
                      type="button"
                      onClick={() => openReminder(reminder)}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 py-2 text-left hover:bg-raised"
                    >
                      <Bell size={15} className="shrink-0 text-muted" aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">{reminder.title}</span>
                        <span className="truncate text-xs text-muted">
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
