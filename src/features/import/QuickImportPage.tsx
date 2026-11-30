import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';
import { getRepositories } from '@/data';
import { findDuplicates, parseQuickImport, type ImportItem } from '@/domain/quickImport';
import { followUpDraft, isOpenReminder } from '@/domain/reminders';
import { PRIORITY_LABEL } from '@/domain/tasks';
import { formatDayMonth, formatMinutes, shiftDateKey, todayKey, weekKeys, weekStartOf } from '@/domain/time';
import { PRIORITIES, type Priority } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore } from '@/stores/uiStore';

interface PreviewRow extends ImportItem {
  duplicate: string | null;
  checked: boolean;
  priority: Priority;
}

/** Shown in the empty box: a generic plan that explains each rule beside the line it applies to. */
const EXAMPLE = `Paste your plan here. For example:

1. Write the project report (8)          ← a task, estimated at 8 hours
2. Prepare the client demo - 3 hours     ← another way to write the estimate
3. Review open tickets ()                ← empty brackets: no estimate
4. Update the team wiki                  ← no brackets: no estimate

Followups                                ← everything below becomes a reminder
1. Reply from the design team            ← repeats every day until you get a reply
2. Approval on the budget`;

export function QuickImportPage() {
  const thisWeek = weekStartOf(todayKey());
  const [text, setText] = useState('');
  const [weekStart, setWeekStart] = useState(thisWeek);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [ignored, setIgnored] = useState<{ line: number; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const addWeeklyTasks = useTaskStore((s) => s.addWeeklyTasks);
  const addReminders = useReminderStore((s) => s.addReminders);
  const navigate = useUiStore((s) => s.navigate);

  const preview = async () => {
    setProblem(null);
    setResult(null);
    const parsed = parseQuickImport(text);
    if (parsed.items.length === 0) {
      setRows(null);
      setIgnored(parsed.ignored);
      setProblem('Nothing to import. Number each task (1. 2. 3.) and put follow-ups under a "Followups" heading.');
      return;
    }
    setBusy(true);
    try {
      const repos = await getRepositories();
      const days = weekKeys(weekStart);
      // Compare with everything still open, plus anything already in the target week.
      const [pending, week, unscheduled, reminders] = await Promise.all([
        repos.tasks.listPending(),
        repos.tasks.listInRange(days[0], days[6]),
        repos.tasks.listUnscheduled(weekStart, false),
        repos.reminders.list(),
      ]);
      const tasks = [...pending, ...week, ...unscheduled];
      const reasons = findDuplicates(parsed.items, { tasks, reminders: reminders.filter(isOpenReminder) });
      setRows(
        parsed.items.map((item, i) => ({ ...item, duplicate: reasons[i], checked: reasons[i] === null, priority: 'medium' })),
      );
      setIgnored(parsed.ignored);
    } catch (error) {
      setProblem(`Could not check for duplicates: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const update = (index: number, patch: Partial<PreviewRow>) =>
    setRows((current) => current?.map((row, i) => (i === index ? { ...row, ...patch } : row)) ?? null);

  const counts = useMemo(() => {
    const list = rows ?? [];
    return {
      duplicates: list.filter((r) => r.duplicate).length,
      tasks: list.filter((r) => r.checked && r.kind === 'task').length,
      reminders: list.filter((r) => r.checked && r.kind === 'reminder').length,
    };
  }, [rows]);

  const add = async () => {
    if (!rows) return;
    setBusy(true);
    setProblem(null);
    const chosen = rows.filter((r) => r.checked);
    const taskItems = chosen.filter((r) => r.kind === 'task');
    const reminderItems = chosen.filter((r) => r.kind === 'reminder');
    const addedTasks = taskItems.length > 0 ? await addWeeklyTasks(taskItems, weekStart) : 0;
    if (addedTasks !== taskItems.length) {
      setBusy(false);
      setProblem('The tasks could not be added. Nothing was imported.');
      return;
    }
    const firstDue = weekStart === thisWeek ? todayKey() : weekStart;
    const addedReminders =
      reminderItems.length > 0 ? await addReminders(reminderItems.map((r) => followUpDraft(r.title, firstDue))) : 0;
    setBusy(false);
    if (addedReminders !== reminderItems.length) {
      setProblem(`${addedTasks} tasks were added, but the reminders could not be saved.`);
      return;
    }
    setResult(
      `Added ${addedTasks} ${addedTasks === 1 ? 'task' : 'tasks'} and ${addedReminders} ${addedReminders === 1 ? 'reminder' : 'reminders'}.`,
    );
    setRows(null);
    setText('');
    setIgnored([]);
  };

  const weekLabel = (start: string) => `Week of ${formatDayMonth(start)}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Quick Import</h1>
        <p className="m-0 text-muted">
          Paste your plan. Numbered lines become tasks in Unscheduled; lines under “Followups” become reminders that repeat
          every day until you get a reply. A number in brackets <code>(8)</code> or <code>- 24 hours</code> is the estimate.
        </p>
      </div>

      {result ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-4 py-3">
          <CheckCircle2 size={16} className="text-ok" aria-hidden="true" />
          <span className="flex-1">{result}</span>
          <Button size="sm" onClick={() => navigate('weekly')}>
            Open Weekly Tasks
          </Button>
        </div>
      ) : null}

      <section aria-label="Paste" className="flex flex-col gap-3 rounded-[14px] border border-line bg-panel p-5 shadow-card">
        <Textarea
          rows={12}
          value={text}
          placeholder={EXAMPLE}
          aria-label="Text to import"
          className="font-mono text-[13px]"
          onChange={(e) => {
            setText(e.target.value);
            setRows(null);
          }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[13px] text-muted">
            Add to
            <select
              value={weekStart}
              onChange={(e) => {
                setWeekStart(e.target.value);
                setRows(null);
              }}
              className="h-[30px] rounded-[9px] border border-line bg-panel px-2 text-[13px] font-medium text-text"
            >
              <option value={thisWeek}>This week ({weekLabel(thisWeek)})</option>
              <option value={shiftDateKey(thisWeek, 7)}>Next week ({weekLabel(shiftDateKey(thisWeek, 7))})</option>
            </select>
          </label>
          <div className="flex-1" />
          <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void preview()}>
            Preview
          </Button>
        </div>
      </section>

      {problem ? (
        <p role="alert" className="m-0 rounded-lg bg-urg-bg px-3 py-2 text-[13px] text-urg">
          {problem}
        </p>
      ) : null}

      {rows ? (
        <section aria-label="Preview" className="flex flex-col gap-3">
          {counts.duplicates > 0 ? (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-high bg-high-bg px-3 py-2 text-high">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {counts.duplicates} {counts.duplicates === 1 ? 'line looks like a duplicate' : 'lines look like duplicates'} and{' '}
                {counts.duplicates === 1 ? 'is' : 'are'} not ticked. Tick one to add it anyway.
              </span>
            </div>
          ) : null}

          <div className="overflow-hidden rounded-[14px] border border-line bg-panel shadow-card">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-side text-xs text-muted">
                <tr>
                  <th className="w-10 px-3 py-2 font-medium">
                    <span className="sr-only">Add</span>
                  </th>
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="w-40 px-3 py-2 font-medium">Becomes</th>
                  <th className="w-24 px-3 py-2 font-medium">Estimate</th>
                  <th className="w-32 px-3 py-2 font-medium">Priority</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.line}-${row.title}`} className={cn('border-t border-line', !row.checked && 'text-muted')}>
                    <td className="px-3 py-2 align-top">
                      <input
                        type="checkbox"
                        checked={row.checked}
                        aria-label={`Add ${row.title}`}
                        onChange={(e) => update(index, { checked: e.target.checked })}
                        className="h-4 w-4 accent-accent"
                      />
                    </td>
                    <td className="px-3 py-2 align-top">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium text-text">{row.title}</span>
                        {row.duplicate ? (
                          <span className="flex items-center gap-1 text-xs text-high">
                            <AlertTriangle size={12} aria-hidden="true" />
                            Duplicate: {row.duplicate}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top whitespace-nowrap">{row.kind === 'task' ? 'Task · Unscheduled' : 'Reminder · daily'}</td>
                    <td className="px-3 py-2 align-top tabular-nums">
                      {row.kind === 'task' ? (row.estimatedMinutes > 0 ? formatMinutes(row.estimatedMinutes) : 'None') : '—'}
                    </td>
                    <td className="px-3 py-2 align-top">
                      {row.kind === 'task' ? (
                        <select
                          value={row.priority}
                          aria-label={`Priority for ${row.title}`}
                          onChange={(e) => update(index, { priority: e.target.value as Priority })}
                          className="h-[28px] rounded-[8px] border border-line bg-panel px-1.5 text-[13px] text-text"
                        >
                          {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {PRIORITY_LABEL[p]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {ignored.length > 0 ? (
            <p className="m-0 text-xs text-muted">
              Skipped {ignored.length} unnumbered {ignored.length === 1 ? 'line' : 'lines'}:{' '}
              {ignored.map((l) => `line ${l.line} “${l.text}”`).join(', ')}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <span className="text-[13px] text-muted">
              {counts.tasks} {counts.tasks === 1 ? 'task' : 'tasks'} and {counts.reminders}{' '}
              {counts.reminders === 1 ? 'reminder' : 'reminders'} will be added to {weekLabel(weekStart).toLowerCase()}.
            </span>
            <Button onClick={() => setRows(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={busy || counts.tasks + counts.reminders === 0}
              onClick={() => void add()}
            >
              {busy ? 'Adding…' : `Add ${counts.tasks + counts.reminders} items`}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
