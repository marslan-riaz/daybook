import { ArrowRight, Copy, Play, Square, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { changedTemplateFields } from '@/domain/recurrence';
import { draftFromTask, normalizeDraft, validateDraft } from '@/domain/tasks';
import { elapsedSeconds, formatClock } from '@/domain/time';
import type { Task, TaskDraft } from '@/domain/types';
import { useNow } from '@/hooks/useNow';
import { tomorrowOf, useTaskStore, type SeriesScope } from '@/stores/taskStore';
import { Attachments } from './Attachments';
import { RepeatSection } from './RepeatSection';
import { TaskFields } from './TaskFields';

const sameDraft = (a: TaskDraft, b: TaskDraft) => JSON.stringify(a) === JSON.stringify(b);

/** Side panel for viewing and editing the selected task. */
export function TaskDetailPanel({ task }: { task: Task }) {
  const { saveTask, removeWithScope, duplicateTask, moveTask, startTimer, stopTimer, select } = useTaskStore();
  const [draft, setDraft] = useState<TaskDraft>(() => draftFromTask(task));
  const [problems, setProblems] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** For a repeating task whose shared fields changed: ask where the edit applies. */
  const [askScope, setAskScope] = useState(false);

  // Reload the form when another task is selected or this one changes underneath (e.g. timer stopped).
  useEffect(() => {
    setDraft(draftFromTask(task));
    setProblems([]);
    setConfirmDelete(false);
    setAskScope(false);
  }, [task.id, task.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const running = task.timerStartedAt !== null;
  const now = useNow(running);
  const dirty = !sameDraft(draft, draftFromTask(task));

  const save = async (scope?: SeriesScope) => {
    const clean = normalizeDraft(draft);
    const found = validateDraft(clean);
    setProblems(found);
    if (found.length > 0) return;
    const sharesFields = task.seriesId !== null && Object.keys(changedTemplateFields(draftFromTask(task), clean)).length > 0;
    if (sharesFields && !scope) {
      setAskScope(true);
      return;
    }
    setAskScope(false);
    await saveTask(task, clean, scope ?? 'one');
  };

  return (
    <aside
      aria-label="Task details"
      className="flex min-w-0 flex-col gap-5 rounded-[8px] bg-panel p-7 shadow-sheet xl:sticky xl:top-0"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">Task details</h2>
        <Button size="icon" variant="ghost" aria-label="Close details" onClick={() => select(null)}>
          <X size={14} aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 border-y border-line py-4">
        <div className="flex flex-col gap-1">
          <span className={running ? 'text-[13px] font-medium text-signal-ink' : 'text-[13px] text-muted'}>{running ? 'Timer running' : 'Timer'}</span>
          <span className="font-mono text-[28px] leading-none tabular-nums">
            {formatClock(running && task.timerStartedAt ? elapsedSeconds(task.timerStartedAt, now) : 0)}
          </span>
        </div>
        {running ? (
          <Button variant="primary" onClick={() => void stopTimer(task)}>
            <Square size={12} fill="currentColor" aria-hidden="true" />
            Stop
          </Button>
        ) : (
          <Button onClick={() => void startTimer(task)} disabled={task.status === 'completed'}>
            <Play size={12} fill="currentColor" aria-hidden="true" />
            Start
          </Button>
        )}
      </div>

      <TaskFields draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />

      {problems.length > 0 ? (
        <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
          {problems.join(' ')}
        </p>
      ) : null}

      {askScope ? (
        <div role="group" aria-label="Apply changes to" className="flex flex-wrap items-center justify-end gap-2 rounded-[8px] bg-raised px-3 py-2.5">
          <span className="flex-1 text-[13px]">This task repeats. Apply the changes to:</span>
          <Button size="sm" onClick={() => setAskScope(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => void save('one')}>
            This task only
          </Button>
          <Button size="sm" variant="primary" onClick={() => void save('following')}>
            This and following
          </Button>
        </div>
      ) : (
        <div className="flex justify-end gap-2">
          <Button disabled={!dirty} onClick={() => setDraft(draftFromTask(task))}>
            Discard
          </Button>
          <Button variant="primary" disabled={!dirty} onClick={() => void save()}>
            Save changes
          </Button>
        </div>
      )}

      <RepeatSection task={task} />

      <Attachments taskId={task.id} />

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button size="sm" onClick={() => void duplicateTask(task)}>
          <Copy size={13} aria-hidden="true" />
          Duplicate
        </Button>
        {task.taskDate ? (
          <Button size="sm" onClick={() => void moveTask(task, tomorrowOf(task.taskDate!))}>
            <ArrowRight size={13} aria-hidden="true" />
            Move to next day
          </Button>
        ) : null}
        <div className="flex-1" />
        {confirmDelete ? (
          <>
            <Button size="sm" onClick={() => setConfirmDelete(false)}>
              Keep
            </Button>
            {task.seriesId ? (
              <>
                <Button size="sm" variant="danger" onClick={() => void removeWithScope(task, 'one')}>
                  Delete this one
                </Button>
                <Button size="sm" variant="danger" onClick={() => void removeWithScope(task, 'following')}>
                  This and following
                </Button>
              </>
            ) : (
              <Button size="sm" variant="danger" onClick={() => void removeWithScope(task, 'one')}>
                Delete task
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={13} aria-hidden="true" />
            Delete
          </Button>
        )}
      </div>
    </aside>
  );
}
