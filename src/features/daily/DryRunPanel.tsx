import { FlaskConical, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { getRepositories } from '@/data';
import { DRY_RUN_OUTCOME_LABEL, MAX_FIX_ATTEMPTS, type DryRunScenario } from '@/domain/dryRun';
import { formatDayTime } from '@/domain/time';
import type { AgentRun, Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';

const STATUS_TONE: Record<AgentRun['status'], string> = {
  running: 'bg-med-bg text-med',
  ready_for_review: 'bg-ok-bg text-ok',
  needs_input: 'bg-warn-bg text-warn',
  interrupted: 'bg-low-bg text-low',
};

/**
 * "Dry run agents": plays a simulated run of stub agents on this ticket. The steps land in
 * the comments, labelled Simulated; the ticket's own status never changes.
 */
export function DryRunPanel({ task }: { task: Task }) {
  const version = useTaskStore((s) => s.version);
  const startDryRun = useTaskStore((s) => s.startDryRun);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [scenario, setScenario] = useState<DryRunScenario>('fix_passes');
  // Set on click, before storage answers, so a quick second click does nothing.
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getRepositories()
      .then((repos) => repos.runs.listForTask(task.id))
      .then((list) => !cancelled && setRuns(list.filter((r) => r.kind === 'dry_run')))
      .catch((error) => console.error('Could not load runs', error));
    return () => {
      cancelled = true;
    };
  }, [task.id, version]);

  const running = starting || runs.some((r) => r.status === 'running');
  const open = task.status === 'pending';

  const start = async () => {
    if (running) return;
    setStarting(true);
    try {
      await startDryRun(task.id, scenario);
    } finally {
      setStarting(false);
    }
  };

  return (
    <section aria-labelledby={`dry-run-${task.id}`} className="flex flex-col gap-2.5 rounded-[8px] border border-dashed border-line-strong p-3">
      <div className="flex flex-wrap items-center gap-2">
        <FlaskConical size={14} className="text-muted" aria-hidden="true" />
        <span id={`dry-run-${task.id}`} className="text-[13px] font-semibold">
          Dry run agents
        </span>
        <span className="rounded-[5px] bg-warn-bg px-1.5 py-px text-[11.5px] font-medium text-warn">Simulated</span>
      </div>
      <p className="m-0 text-[12.5px] text-muted">
        Stub agents play a sample run on this ticket: Claude proposes, Codex checks, Claude fixes (up to {MAX_FIX_ATTEMPTS} tries), Codex
        verifies. Steps appear in the comments. No real agent, command or repository is used, and the ticket stays as it is.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <span>Scenario</span>
          <select
            value={scenario}
            disabled={running}
            onChange={(e) => setScenario(e.target.value as DryRunScenario)}
            className="h-8 cursor-pointer rounded-[7px] border border-line bg-panel px-2 text-[13px] font-medium text-text"
          >
            <option value="fix_passes">Fix passes</option>
            <option value="fix_keeps_failing">Fix keeps failing</option>
          </select>
        </label>
        <Button size="sm" variant="primary" disabled={running || !open} onClick={() => void start()} title={open ? undefined : 'Reopen the task to dry run it'}>
          {running ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <FlaskConical size={13} aria-hidden="true" />}
          {running ? 'Running…' : 'Dry run agents'}
        </Button>
      </div>

      {runs.length > 0 ? (
        <ol aria-label="Run history" className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
          {runs.slice(0, 5).map((run) => (
            <li key={run.id} className="flex items-center gap-2">
              <span className="text-muted">Simulated run</span>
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
    </section>
  );
}
