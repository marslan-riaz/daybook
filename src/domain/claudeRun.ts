import type { AgentRunStatus, Task } from './types';

/**
 * "Run Claude once": the rules that do not need the desktop shell. The checks that matter
 * for safety (the folder is not Nudge, it is the configured billing repo, HEAD is at the
 * confirmed revision) are enforced again in src-tauri/src/agent_run.rs.
 */

export const DEFAULT_CLAUDE_TIMEOUT_MINUTES = 15;
export const MAX_CLAUDE_TIMEOUT_MINUTES = 60;

/** What the shell reports about the selected folder before launch. */
export interface ClaudePreflight {
  repoPath: string;
  baseRevision: string;
  branch: string | null;
  subject: string;
  hasUncommittedChanges: boolean;
}

/** What one run produced. */
export interface ClaudeRunOutcome {
  kind: 'diff' | 'no_changes' | 'blocked' | 'timeout' | 'failed';
  message: string;
  diffStat: string;
  diffPreview: string;
  diffTruncated: boolean;
  diffPath: string | null;
  exitCode: number | null;
  durationSecs: number;
  worktreeRemoved: boolean;
}

/** Folder paths compared as typed: trailing slashes ignored. The shell compares real paths. */
export const sameFolder = (a: string, b: string) => a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '');

/** Why the selected folder cannot be used, or null. Nudge's own folder is caught by the shell. */
export function folderProblem(configured: string, selected: string): string | null {
  if (!configured.trim()) return 'Set the billing repo folder in Settings first.';
  if (!selected.trim()) return 'Choose the billing repo folder.';
  if (!sameFolder(configured, selected)) return `${selected} is not the configured billing repo (${configured}).`;
  return null;
}

/** The instructions Claude gets: the ticket, the revision, and the limits of this run. */
export function buildClaudePrompt(task: Pick<Task, 'title' | 'description' | 'notes'>, preflight: ClaudePreflight): string {
  return [
    'You are working on one ticket in a disposable copy (a Git worktree) of the billing repository,',
    `checked out at revision ${preflight.baseRevision}.`,
    '',
    `Ticket: ${task.title}`,
    task.description.trim() ? `Description:\n${task.description.trim()}` : '',
    task.notes.trim() ? `Notes:\n${task.notes.trim()}` : '',
    '',
    'Make the change this ticket asks for by editing files in the current folder.',
    'Do not commit, push, merge or run commands; your file changes are collected as a diff for review.',
    'Finish with a short summary of what you changed and why.',
    'If you cannot do the ticket (missing information, unclear requirement, or anything risky), make no changes',
    'and reply with a line starting with "BLOCKED:" that says what you need.',
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n');
}

/** A diff is ready for review; anything else needs the user. */
export const runStatusFor = (outcome: ClaudeRunOutcome['kind']): Exclude<AgentRunStatus, 'running'> =>
  outcome === 'diff' ? 'ready_for_review' : 'needs_input';

const OUTCOME_TITLE: Record<ClaudeRunOutcome['kind'], string> = {
  diff: 'proposed a change (not committed, not pushed)',
  no_changes: 'finished without changing any file',
  blocked: 'is blocked',
  timeout: 'was stopped at the timeout',
  failed: 'could not finish',
};

/** The comment that records a run on the ticket. */
export function outcomeComment(outcome: ClaudeRunOutcome, preflight: ClaudePreflight): string {
  const lines = [
    `Run Claude once: Claude ${OUTCOME_TITLE[outcome.kind]}.`,
    `Repo: ${preflight.repoPath}`,
    `Base revision: ${preflight.baseRevision}${preflight.branch ? ` (${preflight.branch})` : ''}`,
    `Took ${outcome.durationSecs} s${outcome.exitCode !== null ? `, exit code ${outcome.exitCode}` : ''}.`,
  ];
  if (outcome.message.trim()) lines.push('', outcome.kind === 'diff' ? 'Summary:' : 'Details:', outcome.message.trim());
  if (outcome.diffPreview) {
    lines.push('', outcome.diffStat.trim(), '', '```diff', outcome.diffPreview, '```');
    if (outcome.diffTruncated) lines.push('(Diff shortened here.)');
  }
  if (outcome.diffPath) lines.push(`Full diff: ${outcome.diffPath}`);
  return lines.join('\n');
}

/** The comment for a run that never produced an outcome (the launch itself failed). */
export const launchErrorComment = (reason: string, preflight: ClaudePreflight) =>
  [
    'Run Claude once: the run could not start or finish.',
    `Repo: ${preflight.repoPath}`,
    `Base revision: ${preflight.baseRevision}`,
    '',
    `Blocker: ${reason}`,
  ].join('\n');
