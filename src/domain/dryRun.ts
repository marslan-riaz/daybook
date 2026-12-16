import type { AgentRunStatus } from './types';

/**
 * A simulated "dry run" of agents on a task: a fixed script played by stub agents, to show
 * how a run would look on the ticket. Nothing here calls a real agent, runs a command or
 * touches any repository; the steps are canned text. Pure: the store posts the steps.
 *
 * Sequence: Claude proposes a change, Codex checks it and finds a failure, Claude fixes it,
 * Codex verifies. If the fix keeps failing, Claude gets at most MAX_FIX_ATTEMPTS tries and
 * the run ends at "Needs your input".
 */

export const MAX_FIX_ATTEMPTS = 2;

export const STUB_CLAUDE = 'Claude (stub)';
export const STUB_CODEX = 'Codex (stub)';

export type DryRunScenario =
  /** The first fix passes verification. */
  | 'fix_passes'
  /** Every fix fails verification. */
  | 'fix_keeps_failing';

export interface DryRunStep {
  agent: typeof STUB_CLAUDE | typeof STUB_CODEX;
  /** What the step is, for tests and labels. */
  kind: 'propose' | 'check_failed' | 'fix' | 'verify_passed' | 'verify_failed' | 'hand_back';
  body: string;
}

export interface DryRunPlan {
  steps: DryRunStep[];
  outcome: Exclude<AgentRunStatus, 'running' | 'interrupted'>;
}

export const DRY_RUN_OUTCOME_LABEL: Record<AgentRunStatus, string> = {
  running: 'Running',
  ready_for_review: 'Ready for your review',
  needs_input: 'Needs your input',
  interrupted: 'Interrupted',
};

/** Every step body starts with this, so a simulated step can never pass for real work. */
export const SIMULATED_PREFIX = 'Simulated: ';

export function planDryRun(taskTitle: string, scenario: DryRunScenario = 'fix_passes'): DryRunPlan {
  const step = (agent: DryRunStep['agent'], kind: DryRunStep['kind'], text: string): DryRunStep => ({
    agent,
    kind,
    body: `${SIMULATED_PREFIX}${text}`,
  });
  const steps: DryRunStep[] = [
    step(STUB_CLAUDE, 'propose', `I propose a change for "${taskTitle}": a first version of the work, ready to check.`),
    step(STUB_CODEX, 'check_failed', 'I checked the proposed change and found a failure: one check does not pass.'),
  ];
  for (let attempt = 1; attempt <= MAX_FIX_ATTEMPTS; attempt += 1) {
    steps.push(step(STUB_CLAUDE, 'fix', `Fix attempt ${attempt} of ${MAX_FIX_ATTEMPTS}: I changed the part that failed.`));
    if (scenario === 'fix_passes') {
      steps.push(step(STUB_CODEX, 'verify_passed', 'I verified the fix: every check passes. Ready for your review.'));
      return { steps, outcome: 'ready_for_review' };
    }
    steps.push(step(STUB_CODEX, 'verify_failed', `I verified fix attempt ${attempt}: the check still fails.`));
  }
  steps.push(
    step(STUB_CLAUDE, 'hand_back', `The check still fails after ${MAX_FIX_ATTEMPTS} fix attempts. I am stopping here: this needs your input.`),
  );
  return { steps, outcome: 'needs_input' };
}
