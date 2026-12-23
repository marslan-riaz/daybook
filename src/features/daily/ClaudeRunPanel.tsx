import { FolderOpen, Loader2, Play, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { getRepositories } from '@/data';
import type { ClaudePreflight } from '@/domain/claudeRun';
import { DRY_RUN_OUTCOME_LABEL } from '@/domain/dryRun';
import { formatDayTime } from '@/domain/time';
import type { AgentRun, Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { desktopLauncher } from '@/platform/agentRun';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskStore } from '@/stores/taskStore';

const STATUS_TONE: Record<AgentRun['status'], string> = {
  running: 'bg-med-bg text-med',
  ready_for_review: 'bg-ok-bg text-ok',
  needs_input: 'bg-warn-bg text-warn',
  interrupted: 'bg-low-bg text-low',
};

/**
 * "Run Claude once": a manual, real Claude run on this ticket, in a disposable worktree of
 * the billing repo. Nothing starts until the user confirms the ticket, folder and revision.
 */
export function ClaudeRunPanel({ task }: { task: Task }) {
  const version = useTaskStore((s) => s.version);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getRepositories()
      .then((repos) => repos.runs.listForTask(task.id))
      .then((list) => !cancelled && setRuns(list.filter((r) => r.kind === 'claude_once')))
      .catch((error) => console.error('Could not load runs', error));
    return () => {
      cancelled = true;
    };
  }, [task.id, version]);

  const running = runs.some((r) => r.status === 'running');

  return (
    <section aria-labelledby={`claude-run-${task.id}`} className="flex flex-col gap-2.5 rounded-[8px] border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Play size={13} className="text-muted" aria-hidden="true" />
        <span id={`claude-run-${task.id}`} className="text-[13px] font-semibold">
          Run Claude once
        </span>
        <span className="text-[12px] text-muted">real run, you confirm first</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={running || task.status !== 'pending' || !desktopLauncher.available} onClick={() => setConfirming(true)}>
          {running ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          {running ? 'Claude is running…' : 'Run Claude once…'}
        </Button>
        {!desktopLauncher.available ? <span className="text-[12.5px] text-muted">Desktop app only.</span> : null}
      </div>
      {runs.length > 0 ? (
        <ol aria-label="Claude runs" className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
          {runs.slice(0, 5).map((run) => (
            <li key={run.id} className="flex items-center gap-2">
              <span className="text-muted">Claude run</span>
              <time dateTime={run.startedAt} className="font-mono text-[11.5px] text-muted tabular-nums">
                {formatDayTime(new Date(run.startedAt))}
              </time>
              <span className={cn('ml-auto rounded-[5px] px-1.5 py-px font-medium', STATUS_TONE[run.status])}>
                {DRY_RUN_OUTCOME_LABEL[run.status]}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {confirming ? <ConfirmClaudeRun task={task} onClose={() => setConfirming(false)} /> : null}
    </section>
  );
}

/** Shows exactly what will run, checks it, and starts only on "Start run". */
function ConfirmClaudeRun({ task, onClose }: { task: Task; onClose: () => void }) {
  const configured = useSettingsStore((s) => s.billingRepoPath);
  const timeoutMinutes = useSettingsStore((s) => s.claudeTimeoutMinutes);
  const checkClaudeRun = useTaskStore((s) => s.checkClaudeRun);
  const runClaudeOnce = useTaskStore((s) => s.runClaudeOnce);
  const [selected, setSelected] = useState(configured);
  const [checking, setChecking] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<ClaudePreflight | null>(null);
  const [claudePath, setClaudePath] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    setPreflight(null);
    setProblem(null);
    void checkClaudeRun(task.id, selected).then((check) => {
      if (cancelled) return;
      if (check.ok) setPreflight(check.preflight);
      else setProblem(check.reason);
      setChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, [task.id, selected, checkClaudeRun]);

  useEffect(() => {
    void desktopLauncher.claudePath().then(setClaudePath);
  }, []);

  const ready = !checking && preflight !== null && !!claudePath;

  const start = () => {
    if (!preflight) return;
    onClose();
    void runClaudeOnce({ taskId: task.id, selected, preflight });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Run Claude once" description="Check what will run. Nothing starts until you press Start run." className="w-[min(640px,94vw)]">
        <dl className="m-0 grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13.5px]">
          <dt className="text-muted">Ticket</dt>
          <dd className="m-0 [overflow-wrap:anywhere]">
            <span className="font-medium">{task.title}</span>
            <span className="block font-mono text-[11.5px] text-muted">{task.id}</span>
          </dd>
          <dt className="text-muted">Billing repo</dt>
          <dd className="m-0 font-mono text-[12.5px] [overflow-wrap:anywhere]">{configured || 'Not set (Settings, Run Claude once)'}</dd>
          <dt className="text-muted">Selected folder</dt>
          <dd className="m-0 flex flex-col items-start gap-1.5">
            <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{selected || 'None'}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void desktopLauncher.pickFolder().then((folder) => folder && setSelected(folder))}
            >
              <FolderOpen size={13} aria-hidden="true" />
              Choose another folder…
            </Button>
          </dd>
          <dt className="text-muted">Base revision</dt>
          <dd className="m-0">
            {checking ? (
              <span className="text-muted">Checking…</span>
            ) : preflight ? (
              <>
                <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{preflight.baseRevision}</span>
                <span className="block text-[12.5px] text-muted">
                  {preflight.branch ? `${preflight.branch}: ` : 'Detached: '}
                  {preflight.subject}
                </span>
              </>
            ) : (
              <span className="text-muted">Not available</span>
            )}
          </dd>
          <dt className="text-muted">Claude</dt>
          <dd className="m-0 font-mono text-[12.5px] [overflow-wrap:anywhere]">
            {claudePath === undefined ? 'Looking…' : (claudePath ?? 'Not found on this Mac')}
          </dd>
        </dl>

        {preflight?.hasUncommittedChanges ? (
          <p className="m-0 flex items-start gap-2 rounded-[7px] bg-warn-bg px-3 py-2 text-[13px] text-warn">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            The billing repo has uncommitted changes. They are not part of the run: Claude starts from the revision above.
          </p>
        ) : null}
        {problem ? (
          <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
            Cannot start: {problem}
          </p>
        ) : null}

        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[12.5px] text-muted">
          <li>Runs once in a disposable Git worktree at the revision above, removed afterwards.</li>
          <li>File tools only: no shell commands, web access or sub-agents. The repo’s own Claude settings and hooks are ignored.</li>
          <li>Stops after {timeoutMinutes} min. No retries, commits, pushes or merges; the ticket stays open.</li>
          <li>The diff, or what blocked Claude, is added to this ticket’s comments. It uses your Claude account and its usage limits.</li>
        </ul>

        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button>Cancel</Button>
          </DialogClose>
          <Button variant="primary" disabled={!ready} onClick={start}>
            <Play size={13} aria-hidden="true" />
            Start run
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
