import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, ArrowRightLeft, Copy, Play, Square, Trash2, X } from 'lucide-react';
import { workspaceInfo } from '@/domain/workspaces';
import { useOtherWorkspaces, useWorkspaceStore } from '@/stores/workspaceStore';
import { SourceTag } from '@/components/SourceTag';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { mergeEdits } from '@/domain/merge';
import { isHosted, isMacCloud } from '@/platform/runtime';
import { changedTemplateFields } from '@/domain/recurrence';
import { draftFromTask, normalizeDraft, validateDraft } from '@/domain/tasks';
import { elapsedSeconds, formatClock } from '@/domain/time';
import type { Task, TaskDraft } from '@/domain/types';
import { useNow } from '@/hooks/useNow';
import { tomorrowOf, useTaskStore, type SeriesScope } from '@/stores/taskStore';
import { Attachments } from './Attachments';
import { TaskComments } from './TaskComments';
import { DryRunPanel } from './DryRunPanel';
import { ClaudeRunPanel } from './ClaudeRunPanel';
import { BuildTestPanel } from './BuildTestPanel';
import { COMMENTS_WORKSPACE } from '@/domain/bridge';
import { RepeatSection } from './RepeatSection';
import { TaskFields } from './TaskFields';

/** Names for the fields another device can have changed at the same time. */
const FIELD_LABEL: Partial<Record<keyof TaskDraft, string>> = {
  title: 'title',
  description: 'description',
  notes: 'notes',
  taskDate: 'date',
  startTime: 'start time',
  estimatedMinutes: 'estimate',
  actualMinutes: 'actual time',
  priority: 'priority',
  category: 'category',
};

const sameDraft = (a: TaskDraft, b: TaskDraft) => JSON.stringify(a) === JSON.stringify(b);

/** Pop-up for viewing and editing the selected task. Closing it (X, Esc, click outside) clears the selection. */
export function TaskDetailPanel({ task }: { task: Task }) {
  const { saveTask, removeWithScope, duplicateTask, moveTask, moveToWorkspace, startTimer, stopTimer, select } = useTaskStore();
  const workspace = useWorkspaceStore((s) => s.active);
  const [draft, setDraft] = useState<TaskDraft>(() => draftFromTask(task));
  const [problems, setProblems] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** For a repeating task whose shared fields changed: ask where the edit applies. */
  const [askScope, setAskScope] = useState(false);
  const targets = useOtherWorkspaces();
  /** Fields edited here that also changed elsewhere (another device, or the timer). */
  const [clashes, setClashes] = useState<(keyof TaskDraft)[]>([]);
  /** The stored copy the form was last filled from. */
  const base = useRef({ id: task.id, draft: draftFromTask(task) });

  // Reload the form when another task is selected or this one changes underneath (the timer
  // stopped, another device saved it). Unsaved edits to other fields are kept.
  useEffect(() => {
    const stored = draftFromTask(task);
    const before = base.current;
    base.current = { id: task.id, draft: stored };
    if (before.id === task.id && !sameDraft(draft, before.draft)) {
      const { merged, conflicts } = mergeEdits(before.draft, draft, stored);
      const mine = normalizeDraft(draft);
      const real = conflicts.filter((key) => key in FIELD_LABEL && mine[key] !== stored[key]);
      // The same value saved from here comes back trimmed; that is not a clash.
      setDraft({ ...merged, ...Object.fromEntries(conflicts.filter((key) => !real.includes(key)).map((key) => [key, stored[key]])) });
      setClashes(real);
      return;
    }
    setDraft(stored);
    setClashes([]);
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
    <DialogPrimitive.Root open onOpenChange={(open) => !open && select(null)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-text/30 backdrop-blur-[1px]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[92vh] w-[min(820px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[10px] border border-line bg-panel shadow-[0_24px_60px_-12px_oklch(20%_0.02_40/0.35)]"
        >
      <div className="flex items-start justify-between gap-3 border-b border-line px-7 pt-6 pb-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center gap-2 text-[13px] text-muted">
            <span>Task details</span>
            <SourceTag task={task} showManual />
          </div>
          <DialogPrimitive.Title className="m-0 font-display text-[22px] leading-tight font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">
            {task.title}
          </DialogPrimitive.Title>
        </div>
        <DialogPrimitive.Close asChild>
          <Button size="icon" variant="ghost" aria-label="Close details">
            <X size={14} aria-hidden="true" />
          </Button>
        </DialogPrimitive.Close>
      </div>

      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-7 py-5">
      <div className={targets.length > 0 ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3'}>
      {targets.length > 0 ? (
      <div role="group" aria-label="Move to another space" className="flex flex-col gap-2 rounded-[8px] bg-raised p-3">
        <span className="text-[13px] text-muted">In {workspaceInfo(workspace).label}. Move this task to:</span>
        <div className="grid grid-cols-2 gap-2">
          {targets.map(({ id, label }) => (
            <Button
              key={id}
              size="sm"
              aria-label={`Move to ${label}`}
              title={`Move this task to ${label}, with its notes, time and images`}
              onClick={() => void moveToWorkspace(task, id)}
            >
              <ArrowRightLeft size={13} aria-hidden="true" />
              {label}
            </Button>
          ))}
        </div>
      </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3 rounded-[8px] bg-raised p-3">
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

      </div>

      <TaskFields draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />

      {problems.length > 0 ? (
        <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
          {problems.join(' ')}
        </p>
      ) : null}

      {clashes.length > 0 ? (
        <div role="alert" className="flex flex-wrap items-center justify-end gap-2 rounded-[8px] bg-high-bg px-3 py-2.5">
          <span className="flex-1 basis-[240px] text-[13px] text-high">
            While you were editing, this task’s {clashes.map((key) => FIELD_LABEL[key]).join(', ')} changed elsewhere.
          </span>
          <Button size="sm" onClick={() => setClashes([])}>
            Keep my changes
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setDraft(draftFromTask(task));
              setClashes([]);
            }}
          >
            Load newer version
          </Button>
        </div>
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
          <Button variant="primary" disabled={!dirty || clashes.length > 0} onClick={() => void save()}>
            Save changes
          </Button>
        </div>
      )}

      <RepeatSection task={task} />

      <Attachments taskId={task.id} />

      {/* Comments: the Agents space's conversation with the agents working on its tasks. */}
      {workspace === COMMENTS_WORKSPACE ? <DryRunPanel task={task} /> : null}
      {workspace === COMMENTS_WORKSPACE && !isHosted ? <ClaudeRunPanel task={task} /> : null}
      {workspace === COMMENTS_WORKSPACE && !isHosted ? <BuildTestPanel task={task} /> : null}
      {workspace === COMMENTS_WORKSPACE && isHosted ? (
        <p className="m-0 border-t border-line pt-4 text-[13px] text-muted">
          {isMacCloud
            ? 'Run Claude once and Build and test are off while Nudge uses the cloud: they use folders and tools on this Mac, outside the cloud’s access rules.'
            : 'Run Claude once and Build and test work only in the Mac app, because they use folders and tools on that Mac.'}
        </p>
      ) : null}
      {workspace === COMMENTS_WORKSPACE ? <TaskComments taskId={task.id} /> : null}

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
      </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
