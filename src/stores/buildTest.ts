import type { Repositories } from '@/data';
import {
  accountsProblem,
  buildTesterPrompt,
  decideVerdict,
  ticketMarkdown,
  verdictComment,
  type AccountStatus,
  type BuildSnapshot,
  type TestObservation,
  type Verdict,
} from '@/domain/buildTest';
import { buildClaudePrompt, folderProblem, type ClaudePreflight } from '@/domain/claudeRun';
import type { BuilderAgent, TesterAgent } from '@/platform/buildTest';

/** A run nobody finished (the app quit) stops blocking the ticket after this long. */
const STALE_AFTER_MS = 4 * 60 * 60 * 1000;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type BuildTestResult =
  | { started: true; verdict: Verdict; reasons: string[]; snapshot: BuildSnapshot | null; observation: TestObservation | null }
  | { started: false; reason: string };

export interface BuildTestConfirmation {
  taskId: string;
  configured: string;
  selected: string;
  /** What the user confirmed: repo and exact base revision (from the folder check). */
  preflight: ClaudePreflight;
  /** The account checks the user saw for both tools in the confirmation. */
  accounts: AccountStatus[];
  timeoutSecs: number;
}

/**
 * One user-confirmed build-and-test run: the builder proposes a change in its own checkout, the
 * tester builds and tests exactly that change in another, and the verdict (Verified, Failed or
 * Blocked) is posted with its evidence on the original ticket. Never retried; the ticket itself
 * is never changed; no QA ticket is created.
 */
export async function startBuildAndTest(
  repos: Repositories,
  builder: BuilderAgent,
  tester: TesterAgent,
  confirmed: BuildTestConfirmation,
  onChange: () => void = () => {},
): Promise<BuildTestResult> {
  const { taskId, configured, selected, preflight, accounts, timeoutSecs } = confirmed;
  const task = await repos.tasks.get(taskId);
  if (!task || task.status !== 'pending') return { started: false, reason: 'This ticket is no longer open.' };
  const problem = folderProblem(configured, selected) ?? accountsProblem(accounts, [builder.id, tester.id]);
  if (problem) return { started: false, reason: problem };

  const run = await repos.runs.start(taskId, 'build_and_test', new Date(Date.now() - STALE_AFTER_MS).toISOString());
  if (!run) return { started: false, reason: 'A run is already in progress on this ticket.' };
  onChange();

  const phase = { runId: run.id, selected, configured, expectedBase: preflight.baseRevision, timeoutSecs };
  let snapshot: BuildSnapshot | null = null;
  let observation: TestObservation | null = null;
  const errors: string[] = [];
  try {
    snapshot = await builder.build({ ...phase, prompt: buildClaudePrompt(task, preflight) });
  } catch (error) {
    errors.push(`${builder.label} could not run: ${message(error)}`);
  }
  // Only a real proposal goes to the tester; otherwise there is nothing to test.
  if (snapshot && snapshot.hasChanges && !snapshot.builder.timedOut && snapshot.builder.exitCode === 0) {
    try {
      observation = await tester.test({ ...phase, expectedTree: snapshot.tree, ticket: ticketMarkdown(task), prompt: buildTesterPrompt(task, snapshot) });
    } catch (error) {
      errors.push(`${tester.label} could not run: ${message(error)}`);
    }
  }

  const decision = decideVerdict({ repoPath: preflight.repoPath, baseRevision: preflight.baseRevision }, snapshot, observation);
  decision.reasons.unshift(...errors);
  try {
    await repos.comments.add({
      taskId,
      authorKind: 'agent',
      authorName: 'Nudge verifier',
      body: verdictComment(decision, preflight, snapshot, observation),
      runId: null,
    });
  } finally {
    await repos.runs.finish(run.id, decision.verdict === 'verified' ? 'ready_for_review' : 'needs_input');
    onChange();
  }
  return { started: true, verdict: decision.verdict, reasons: decision.reasons, snapshot, observation };
}
