import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';
import { PageError, PageHeader, PageShell, SectionHead, Sheet } from '@/components/ui/page';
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
      setProblem(
        addedTasks === 0
          ? 'The tasks could not be added. Nothing was imported.'
          : `Only ${addedTasks} of ${taskItems.length} tasks were added, and no reminders. Press Preview again: lines already added are flagged as duplicates.`,
      );
      return;
    }
    const firstDue = weekStart === thisWeek ? todayKey() : weekStart;
    const addedReminders =
      reminderItems.length > 0 ? await addReminders(reminderItems.map((r) => followUpDraft(r.title, firstDue))) : 0;
    setBusy(false);
    if (addedReminders !== reminderItems.length) {
      setProblem(
        `${addedTasks} tasks were added, but only ${addedReminders} of ${reminderItems.length} reminders. Press Preview again: lines already added are flagged as duplicates.`,
      );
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
    <PageShell className="max-w-[1040px] gap-10">
      <PageHeader eyebrow="Paste a plan, check it, add it" title="Quick Import">
        <p className="m-0 mt-1 max-w-[680px] text-[14px] text-muted">
          Numbered lines become tasks in Unscheduled; lines under “Followups” become reminders that repeat every day until
          you get a reply. A number in brackets <code className="font-mono text-[13px] text-text">(8)</code> or{' '}
          <code className="font-mono text-[13px] text-text">- 24 hours</code> is the estimate.
        </p>
      </PageHeader>

      {result ? (
        <div role="status" className="flex flex-wrap items-center gap-3 border-y border-line py-3">
          <CheckCircle2 size={16} className="text-signal" aria-hidden="true" />
          <span className="flex-1 text-[15px] font-medium">{result}</span>
          <Button size="sm" variant="soft" onClick={() => navigate('weekly')}>
            Open Weekly Tasks
          </Button>
        </div>
      ) : null}

      <Sheet aria-label="Paste" className="flex flex-col gap-4">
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
              className="h-8 cursor-pointer rounded-[7px] border border-line bg-panel px-2 text-[13px] font-medium text-text hover:border-line-strong"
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
      </Sheet>

      {problem ? <PageError>{problem}</PageError> : null}

      {rows ? (
        <section aria-labelledby="preview-head" className="flex flex-col gap-3">
          <SectionHead
            id="preview-head"
            title="Preview"
            aside={
              <span className="font-mono tabular-nums">
                {rows.length} {rows.length === 1 ? 'line' : 'lines'}
              </span>
            }
          />

          {counts.duplicates > 0 ? (
            <div role="alert" className="flex items-start gap-2 rounded-[8px] bg-high-bg px-4 py-3 text-[14px] text-high">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                <span className="font-mono font-semibold tabular-nums">{counts.duplicates}</span>{' '}
                {counts.duplicates === 1 ? 'line looks like a duplicate' : 'lines look like duplicates'} and{' '}
                {counts.duplicates === 1 ? 'is' : 'are'} not ticked. Tick one to add it anyway.
              </span>
            </div>
          ) : null}

          {/* On phones each row wraps instead of squeezing five columns. */}
          <table className="w-full border-collapse border-t border-line-strong text-left max-md:block">
            <thead className="text-[13px] text-muted max-md:sr-only">
              <tr className="border-b border-line">
                <th className="w-10 py-2 pr-3 pl-1 font-normal">
                  <span className="sr-only">Add</span>
                </th>
                <th className="py-2 pr-3 font-normal">Item</th>
                <th className="w-40 py-2 pr-3 font-normal">Becomes</th>
                <th className="w-24 py-2 pr-3 font-normal">Estimate</th>
                <th className="w-32 py-2 pr-1 font-normal">Priority</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {rows.map((row, index) => (
                <tr
                  key={`${row.line}-${row.title}`}
                  className={cn('border-b border-line transition-colors hover:bg-raised max-md:flex max-md:flex-wrap max-md:items-center max-md:py-1.5', !row.checked && 'text-muted')}
                >
                  <td className="py-2.5 pr-3 pl-1 align-top">
                    <input
                      type="checkbox"
                      checked={row.checked}
                      aria-label={`Add ${row.title}`}
                      onChange={(e) => update(index, { checked: e.target.checked })}
                      className="mt-0.5 h-4 w-4 accent-signal"
                    />
                  </td>
                  <td className="py-2.5 pr-3 align-top max-md:flex-1 max-md:basis-[80%] max-md:py-1">
                    <div className="flex flex-col gap-0.5">
                      <span className={cn('text-[15px] font-medium', row.checked ? 'text-text' : 'text-muted')}>{row.title}</span>
                      {row.duplicate ? (
                        <span className="flex items-center gap-1 text-[13px] text-high">
                          <AlertTriangle size={12} aria-hidden="true" />
                          Duplicate: {row.duplicate}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 align-top text-[13px] whitespace-nowrap text-muted max-md:py-1 max-md:pl-7">
                    {row.kind === 'task' ? 'Task · Unscheduled' : 'Reminder · daily'}
                  </td>
                  <td className="py-2.5 pr-3 align-top font-mono text-[13px] tabular-nums">
                    {row.kind === 'task' ? (row.estimatedMinutes > 0 ? formatMinutes(row.estimatedMinutes) : 'None') : '—'}
                  </td>
                  <td className="py-2 pr-1 align-top text-[13px]">
                    {row.kind === 'task' ? (
                      <select
                        value={row.priority}
                        aria-label={`Priority for ${row.title}`}
                        onChange={(e) => update(index, { priority: e.target.value as Priority })}
                        className="h-8 cursor-pointer rounded-[7px] border border-line bg-panel px-1.5 text-[13px] text-text hover:border-line-strong"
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

          {ignored.length > 0 ? (
            <p className="m-0 text-[13px] text-muted">
              Skipped {ignored.length} unnumbered {ignored.length === 1 ? 'line' : 'lines'}:{' '}
              {ignored.map((l) => `line ${l.line} “${l.text}”`).join(', ')}
            </p>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center justify-end gap-3">
            <span className="text-[13px] text-muted">
              <span className="font-mono tabular-nums">{counts.tasks}</span> {counts.tasks === 1 ? 'task' : 'tasks'} and{' '}
              <span className="font-mono tabular-nums">{counts.reminders}</span>{' '}
              {counts.reminders === 1 ? 'reminder' : 'reminders'} will be added to {weekLabel(weekStart).toLowerCase()}.
            </span>
            <Button variant="ghost" onClick={() => setRows(null)}>
              Cancel
            </Button>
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
    </PageShell>
  );
}
