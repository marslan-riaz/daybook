import type { Repositories } from '@/data';
import {
  buildClaudePrompt,
  folderProblem,
  launchErrorComment,
  outcomeComment,
  runStatusFor,
  type ClaudePreflight,
  type ClaudeRunOutcome,
} from '@/domain/claudeRun';
import type { Task } from '@/domain/types';
import type { AgentLauncher } from '@/platform/agentRun';

/** A run nobody finished (the app quit) stops blocking the ticket after this long. */
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type ClaudeCheck = { ok: true; task: Task; preflight: ClaudePreflight } | { ok: false; reason: string };

/**
 * Step 1, before any confirmation: the ticket must be an open task in this (Agents) space,
 * and the selected folder must be the configured billing repo (the shell also refuses
 * Nudge's own folder). Returns what the confirmation shows: the ticket and the exact base
 * revision. Starts nothing.
 */
export async function checkClaudeRun(
  repos: Repositories,
  launcher: AgentLauncher,
  taskId: string,
  configured: string,
  selected: string,
): Promise<ClaudeCheck> {
  const task = await repos.tasks.get(taskId);
  if (!task) return { ok: false, reason: 'This ticket no longer exists.' };
  if (task.status !== 'pending') return { ok: false, reason: 'This ticket is done. Reopen it to run Claude on it.' };
  const problem = folderProblem(configured, selected);
  if (problem) return { ok: false, reason: problem };
  try {
    return { ok: true, task, preflight: await launcher.preflight(selected, configured) };
  } catch (error) {
    return { ok: false, reason: message(error) };
  }
}

export type ClaudeRunResult =
  | { started: true; status: 'ready_for_review' | 'needs_input' | 'interrupted'; outcome: ClaudeRunOutcome | null }
  | { started: false; reason: string };

/**
 * Step 2, after the user confirmed: runs Claude once (never retried) and records the diff or
 * the blocker as a comment on the original ticket. The ticket itself is never changed
 * (not completed, not edited). One run at a time per ticket.
 */
export async function startClaudeRun(
  repos: Repositories,
  launcher: AgentLauncher,
  confirmed: { taskId: string; configured: string; selected: string; preflight: ClaudePreflight; timeoutSecs: number },
  onChange: () => void = () => {},
): Promise<ClaudeRunResult> {
  const { taskId, configured, selected, preflight, timeoutSecs } = confirmed;
  const task = await repos.tasks.get(taskId);
  if (!task || task.status !== 'pending') return { started: false, reason: 'This ticket is no longer open.' };
  const problem = folderProblem(configured, selected);
  if (problem) return { started: false, reason: problem };

  const run = await repos.runs.start(taskId, 'claude_once', new Date(Date.now() - STALE_AFTER_MS).toISOString());
  if (!run) return { started: false, reason: 'A run is already in progress on this ticket.' };
  onChange();

  const record = (body: string) => repos.comments.add({ taskId, authorKind: 'agent', authorName: 'Claude', body, runId: null });
  try {
    const outcome = await launcher.runOnce({
      runId: run.id,
      selected,
      configured,
      expectedBase: preflight.baseRevision,
      prompt: buildClaudePrompt(task, preflight),
      timeoutSecs,
    });
    await record(outcomeComment(outcome, preflight));
    const status = runStatusFor(outcome.kind);
    await repos.runs.finish(run.id, status);
    onChange();
    return { started: true, status, outcome };
  } catch (error) {
    // The launch failed (folder changed, claude missing, ...): record the blocker, no retry.
    await record(launchErrorComment(message(error), preflight)).catch(() => {});
    await repos.runs.finish(run.id, 'needs_input').catch(() => {});
    onChange();
    return { started: true, status: 'needs_input', outcome: null };
  }
}
