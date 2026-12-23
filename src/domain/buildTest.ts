import type { ClaudePreflight } from './claudeRun';
import type { Task } from './types';

/**
 * Build and test: Claude (the builder) proposes a change, Codex (the tester) builds and tests
 * exactly that change, and Nudge decides the verdict from what it observed itself
 * (src-tauri/src/build_test.rs), never from the tester's word alone.
 */

export interface LaunchSummary {
  message: string;
  exitCode: number | null;
  timedOut: boolean;
  durationSecs: number;
}

export interface FileChange {
  status: string;
  path: string;
}

/** The builder's proposal, frozen before its checkout was removed. */
export interface BuildSnapshot {
  runId: string;
  repoPath: string;
  baseRevision: string;
  /** Git tree id of base + every proposed change (new files included). */
  tree: string;
  hasChanges: boolean;
  files: FileChange[];
  patchStat: string;
  patchPreview: string;
  patchTruncated: boolean;
  patchPath: string | null;
  builder: LaunchSummary;
  worktreeRemoved: boolean;
}

/** What Nudge saw in the tester's checkout. */
export interface TestObservation {
  repoPath: string;
  baseRevision: string;
  appliedTree: string | null;
  headBefore: string;
  headAfter: string | null;
  tampered: FileChange[];
  added: FileChange[];
  notStarted: string | null;
  tester: LaunchSummary | null;
  /** `.nudge/test-report.json` as the tester wrote it. */
  report: string | null;
  worktreeRemoved: boolean;
}

/** The report the tester must write to `.nudge/test-report.json`. */
export interface TesterReport {
  verdict: 'pass' | 'fail' | 'blocked';
  repoPath: string;
  baseRevision: string;
  snapshotTree: string;
  summary?: string;
  commands: { command: string; exitCode: number; output: string }[];
}

export type Verdict = 'verified' | 'failed' | 'blocked';

export interface VerdictDecision {
  verdict: Verdict;
  /** Why it is not Verified (empty when it is). */
  reasons: string[];
  report: TesterReport | null;
}

export const VERDICT_LABEL: Record<Verdict, string> = { verified: 'Verified', failed: 'Failed', blocked: 'Blocked' };

const samePath = (a: string, b: string) => a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '');

/** The tester's report, or null when it is missing or not in the expected shape. */
export function parseReport(raw: string | null): TesterReport | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!['pass', 'fail', 'blocked'].includes(r.verdict as string)) return null;
  if (typeof r.repoPath !== 'string' || typeof r.baseRevision !== 'string' || typeof r.snapshotTree !== 'string') return null;
  if (!Array.isArray(r.commands)) return null;
  const commands = r.commands
    .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
    .filter((c) => typeof c.command === 'string' && typeof c.exitCode === 'number')
    .map((c) => ({ command: c.command as string, exitCode: c.exitCode as number, output: typeof c.output === 'string' ? c.output : '' }));
  if (commands.length !== r.commands.length) return null;
  return {
    verdict: r.verdict as TesterReport['verdict'],
    repoPath: r.repoPath,
    baseRevision: r.baseRevision,
    snapshotTree: r.snapshotTree,
    ...(typeof r.summary === 'string' ? { summary: r.summary } : {}),
    commands,
  };
}

/**
 * Verified only when everything lines up: the builder changed something; the tester's checkout
 * held exactly that change at the confirmed revision; the tester did not edit proposed files or
 * commit; it finished; and its report says pass, names the same repo, revision and change, and
 * shows passing commands. Failed: the same checks hold and the report says fail. Otherwise Blocked.
 */
export function decideVerdict(
  expected: { repoPath: string; baseRevision: string },
  snapshot: BuildSnapshot | null,
  observation: TestObservation | null,
): VerdictDecision {
  const reasons: string[] = [];
  if (!snapshot) return { verdict: 'blocked', reasons: ['The builder did not produce a proposal.'], report: null };
  if (!samePath(snapshot.repoPath, expected.repoPath) || snapshot.baseRevision !== expected.baseRevision) {
    reasons.push('The proposal was made for another repo or revision.');
  }
  if (snapshot.builder.timedOut) reasons.push('The builder was stopped at the time limit.');
  else if (snapshot.builder.exitCode !== 0) reasons.push(`The builder did not finish (exit code ${snapshot.builder.exitCode ?? 'none'}).`);
  if (!snapshot.hasChanges) reasons.push('The builder proposed no change.');
  if (reasons.length > 0 || !observation) {
    if (!observation && reasons.length === 0) reasons.push('The tester did not run.');
    return { verdict: 'blocked', reasons, report: null };
  }

  // What Nudge saw itself.
  if (observation.notStarted) reasons.push(observation.notStarted);
  if (!samePath(observation.repoPath, expected.repoPath)) reasons.push('The tester worked on another repo.');
  if (observation.baseRevision !== expected.baseRevision || observation.headBefore !== expected.baseRevision) {
    reasons.push('The tester’s checkout was not at the confirmed revision.');
  }
  if (observation.appliedTree !== snapshot.tree) reasons.push('The tester’s checkout did not hold the proposed change (it may have tested the base).');
  if (!observation.notStarted && observation.headAfter !== expected.baseRevision) reasons.push('The tester committed or moved HEAD.');
  if (observation.tampered.length > 0) {
    reasons.push(`The tester changed proposed files: ${observation.tampered.map((f) => `${f.status} ${f.path}`).join(', ')}.`);
  }
  if (!observation.notStarted) {
    if (!observation.tester) reasons.push('The tester did not run.');
    else if (observation.tester.timedOut) reasons.push('The tester was stopped at the time limit.');
    else if (observation.tester.exitCode !== 0) reasons.push(`The tester did not finish (exit code ${observation.tester.exitCode ?? 'none'}).`);
  }

  // What the tester says, which must be about the same repo, revision and change.
  const report = parseReport(observation.report);
  if (!observation.notStarted) {
    if (!report) reasons.push('The tester wrote no valid report (.nudge/test-report.json).');
    else {
      if (!samePath(report.repoPath, expected.repoPath)) reasons.push(`The report is for another repo (${report.repoPath}).`);
      if (report.baseRevision !== expected.baseRevision) reasons.push(`The report is for another revision (${report.baseRevision}).`);
      if (report.snapshotTree !== snapshot.tree) reasons.push(`The report is for another change (tree ${report.snapshotTree}).`);
      if (report.commands.length === 0) reasons.push('The report shows no commands, so there is no test evidence.');
      if (report.verdict === 'blocked') reasons.push(`The tester was blocked${report.summary ? `: ${report.summary}` : '.'}`);
      if (report.verdict === 'pass' && report.commands.some((c) => c.exitCode !== 0)) reasons.push('The report says pass but a command failed.');
    }
  }
  if (reasons.length > 0) return { verdict: 'blocked', reasons, report };
  return report!.verdict === 'pass' ? { verdict: 'verified', reasons, report } : { verdict: 'failed', reasons: ['The tests failed.'], report };
}

/** The original ticket, as the tester reads it in `.nudge/ticket.md`. */
export const ticketMarkdown = (task: Pick<Task, 'id' | 'title' | 'description' | 'notes'>) =>
  [`# ${task.title}`, '', `Ticket id: ${task.id}`, '', '## Requirements', '', task.description.trim() || '(no description)', task.notes.trim() ? `\n## Notes\n\n${task.notes.trim()}` : '']
    .join('\n')
    .trimEnd() + '\n';

/** What the tester is told. The proposal is already applied in its checkout. */
export function buildTesterPrompt(task: Pick<Task, 'title'>, snapshot: BuildSnapshot): string {
  return [
    'You are the independent tester for one ticket. Your current folder is a disposable checkout of the repository',
    `at revision ${snapshot.baseRevision} with the builder's proposed change already applied (Git tree ${snapshot.tree}).`,
    '',
    `Ticket: ${task.title}. The full requirements are in .nudge/ticket.md; the exact proposed change is in .nudge/proposed.patch.`,
    `Changed files: ${snapshot.files.map((f) => `${f.status} ${f.path}`).join(', ') || 'none'}.`,
    '',
    'Build and test this change against the ticket requirements: install what the project needs inside this folder,',
    'run its type check and tests, and check each acceptance criterion in the ticket.',
    'Do not edit, delete or rename any existing or proposed file, and do not commit, push or merge. You may add new files',
    'only for scratch output. Stay inside this folder.',
    '',
    'When done, write .nudge/test-report.json with exactly this shape:',
    `{"verdict":"pass"|"fail"|"blocked","repoPath":"${snapshot.repoPath}","baseRevision":"${snapshot.baseRevision}","snapshotTree":"${snapshot.tree}",`,
    '"summary":"one paragraph","commands":[{"command":"...","exitCode":0,"output":"last lines of output"}]}',
    'Use "pass" only if every check you ran passed and the requirements are met, "fail" if a check or requirement fails,',
    'and "blocked" if you could not build or test it. List every command you ran.',
  ].join('\n');
}

const tail = (text: string, chars = 1200) => (text.length > chars ? `…${text.slice(-chars)}` : text);

/** The comment that records the verdict and its evidence on the original ticket. */
export function verdictComment(decision: VerdictDecision, preflight: ClaudePreflight, snapshot: BuildSnapshot | null, observation: TestObservation | null): string {
  const lines = [
    `Build and test: ${VERDICT_LABEL[decision.verdict]}.`,
    `Repo: ${preflight.repoPath}`,
    `Base revision: ${preflight.baseRevision}${preflight.branch ? ` (${preflight.branch})` : ''}`,
  ];
  if (snapshot) {
    lines.push(`Proposed change (Claude): tree ${snapshot.tree}, ${snapshot.files.length} file(s): ${snapshot.files.map((f) => `${f.status} ${f.path}`).join(', ') || 'none'}`);
    if (snapshot.builder.message.trim()) lines.push(`Claude's summary: ${tail(snapshot.builder.message.trim(), 800)}`);
    if (snapshot.patchPath) lines.push(`Full patch: ${snapshot.patchPath}`);
  }
  if (observation?.appliedTree) lines.push(`Tested (Codex): checkout at ${observation.headBefore} with tree ${observation.appliedTree}`);
  if (decision.reasons.length > 0 && decision.verdict !== 'verified') lines.push('', 'Why:', ...decision.reasons.map((r) => `- ${r}`));
  if (decision.report) {
    if (decision.report.summary) lines.push('', `Codex's summary: ${tail(decision.report.summary, 800)}`);
    lines.push('', 'Test evidence:');
    for (const c of decision.report.commands) {
      lines.push(`- \`${c.command}\` exit ${c.exitCode}`);
      if (c.output.trim()) lines.push('```', tail(c.output.trim()), '```');
    }
  }
  if (observation && observation.added.length > 0) lines.push('', `Files the tester added (not part of the change): ${observation.added.map((f) => f.path).join(', ')}`);
  if (snapshot?.patchPreview) {
    lines.push('', snapshot.patchStat.trim(), '', '```diff', snapshot.patchPreview, '```');
    if (snapshot.patchTruncated) lines.push('(Patch shortened here; see the full patch.)');
  }
  lines.push('', 'Nothing was committed, pushed or merged; the ticket is unchanged.');
  return lines.join('\n');
}

/** A tool's account check, as shown before a live run. */
export interface AccountStatus {
  tool: string;
  found: boolean;
  path: string | null;
  output: string;
  exitCode: number | null;
}

export type AccountRoute = 'subscription' | 'api-key' | 'not-signed-in' | 'missing' | 'unknown';

/**
 * Reads the billing route from a tool's own status output. API keys are never used by a run
 * (they are not passed to agents), and a tool that reports one is refused rather than risk a
 * fallback. `unknown` is shown as written for the user to judge.
 */
export function accountRoute(status: AccountStatus): AccountRoute {
  if (!status.found) return 'missing';
  const text = status.output.toLowerCase();
  if (/not (logged|signed) in|logged out|"loggedin"\s*:\s*false|no credentials/.test(text)) return 'not-signed-in';
  const keyField = /"(apikey|api_key|apikeysource)"\s*:\s*"?([^",}\s]*)/.exec(text);
  const keyInUse = keyField ? !['null', 'none', '', 'false'].includes(keyField[2] ?? '') : /\bapi[ _-]?key\b/.test(text);
  if (keyInUse) return 'api-key';
  if (/claude\.ai|subscription|chatgpt|oauth|"loggedin"\s*:\s*true|logged in/.test(text)) return 'subscription';
  return 'unknown';
}

/** Why the accounts do not allow a run, or null. */
export function accountsProblem(statuses: AccountStatus[], tools: readonly string[]): string | null {
  for (const tool of tools) {
    const status = statuses.find((s) => s.tool === tool);
    if (!status) return `Check the ${tool} account first.`;
    const route = accountRoute(status);
    if (route === 'missing') return `${tool} was not found on this Mac.`;
    if (route === 'not-signed-in') return `${tool} is not signed in. Sign in with your account (not an API key) and check again.`;
    if (route === 'api-key') return `${tool} reports an API key. Runs only use your signed-in account; there is no API-key fallback.`;
  }
  return null;
}
