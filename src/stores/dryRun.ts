import type { Repositories } from '@/data';
import { planDryRun, type DryRunScenario } from '@/domain/dryRun';
import type { AgentRun } from '@/domain/types';

/** A running dry run older than this is treated as abandoned (the app quit mid-run). */
const STALE_AFTER_MS = 10 * 60 * 1000;

export type DryRunResult =
  | { started: true; run: AgentRun; outcome: AgentRun['status'] }
  | { started: false; reason: string };

/**
 * Plays a simulated dry run on a task: each stub agent step is posted as a comment linked to
 * the run (shown as Simulated), then the run is closed with its outcome. Never changes the
 * task itself (status, completion, fields). Refuses when the task is missing or done, or when
 * a run is already in progress on it (a second click), which storage enforces.
 *
 * `pause` waits between steps so the run can be watched (tests pass a no-op); `onStep` runs
 * after each posted step and when the run starts and ends, so screens can refresh.
 */
export async function runDryRun(
  repos: Repositories,
  taskId: string,
  scenario: DryRunScenario,
  {
    pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    stepMs = 700,
    onStep = () => {},
  }: { pause?: (ms: number) => Promise<void>; stepMs?: number; onStep?: () => void } = {},
): Promise<DryRunResult> {
  const task = await repos.tasks.get(taskId);
  if (!task) return { started: false, reason: 'This task no longer exists.' };
  if (task.status !== 'pending') return { started: false, reason: 'Dry runs are for open tasks. Reopen it first.' };

  const run = await repos.runs.start(taskId, 'dry_run', new Date(Date.now() - STALE_AFTER_MS).toISOString());
  if (!run) return { started: false, reason: 'A dry run is already running on this task.' };

  const plan = planDryRun(task.title, scenario);
  onStep();
  try {
    for (const step of plan.steps) {
      await pause(stepMs);
      await repos.comments.add({ taskId, authorKind: 'agent', authorName: step.agent, body: step.body, runId: run.id });
      onStep();
    }
    await repos.runs.finish(run.id, plan.outcome);
    onStep();
    return { started: true, run, outcome: plan.outcome };
  } catch (error) {
    // Whatever happened, release the task so another run can start.
    await repos.runs.finish(run.id, 'interrupted').catch(() => {});
    onStep();
    throw error;
  }
}
