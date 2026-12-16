import { describe, expect, it, vi } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import { buildClaudePrompt, folderProblem, type ClaudePreflight, type ClaudeRunOutcome } from '@/domain/claudeRun';
import { emptyDraft } from '@/domain/tasks';
import type { AgentLauncher } from '@/platform/agentRun';
import { checkClaudeRun, startClaudeRun } from './claudeRun';

// A fake launcher only: no real Claude, no shell, no Git. In-memory storage.

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const BILLING = '/Users/me/code/billing';
const BASE = '3f2c8a105b7e4c1d9a2f6e8b0c4d7a19e5f60718';
const PREFLIGHT: ClaudePreflight = { repoPath: BILLING, baseRevision: BASE, branch: 'main', subject: 'Last commit', hasUncommittedChanges: false };

function fakeLauncher(outcome: Partial<ClaudeRunOutcome> | Error = {}) {
  const launcher: AgentLauncher = {
    available: true,
    claudePath: async () => '/fake/claude',
    pickFolder: async () => BILLING,
    // Mirrors the shell: Nudge's own folder is refused.
    preflight: vi.fn(async (selected: string) => {
      if (selected.endsWith('/daybook')) throw new Error(`${selected} is Nudge itself. Choose the billing repo.`);
      return { ...PREFLIGHT, repoPath: selected };
    }),
    runOnce: vi.fn(async () => {
      if (outcome instanceof Error) throw outcome;
      return {
        kind: 'diff',
        message: 'Rounded invoice totals to cents.',
        diffStat: ' invoice.ts | 2 +-',
        diffPreview: '-total = round(amount)\n+total = round(amount, 2)',
        diffTruncated: false,
        diffPath: '/data/agent-runs/x.diff',
        exitCode: 0,
        durationSecs: 42,
        worktreeRemoved: true,
        ...outcome,
      } as ClaudeRunOutcome;
    }),
  };
  return launcher;
}

async function ticket() {
  const agents = createLocalRepositories(memoryStore(), 'daybook.dev.agents.v1');
  const task = await agents.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Billing: fix invoice rounding', description: 'Round to cents.' });
  return { agents, task };
}
const snapshot = async (repos: ReturnType<typeof createLocalRepositories>, id: string) => JSON.stringify(await repos.tasks.get(id));

describe('Run Claude once: before launch', () => {
  it('regression: refuses a folder that is not the configured billing repo, and never launches', async () => {
    const { agents, task } = await ticket();
    const launcher = fakeLauncher();
    const check = await checkClaudeRun(agents, launcher, task.id, BILLING, '/Users/me/code/other-repo');
    expect(check).toEqual({ ok: false, reason: '/Users/me/code/other-repo is not the configured billing repo (/Users/me/code/billing).' });
    // Even if the confirmation step were skipped, the start refuses the wrong folder too.
    const start = await startClaudeRun(agents, launcher, { taskId: task.id, configured: BILLING, selected: '/Users/me/code/other-repo', preflight: PREFLIGHT, timeoutSecs: 600 });
    expect(start).toMatchObject({ started: false });
    expect(launcher.preflight).not.toHaveBeenCalled();
    expect(launcher.runOnce).not.toHaveBeenCalled();
    expect(await agents.runs.listForTask(task.id)).toEqual([]);
    expect(await agents.comments.listForTask(task.id)).toEqual([]);
  });

  it('refuses Nudge itself and an unset billing repo', async () => {
    const { agents, task } = await ticket();
    const launcher = fakeLauncher();
    const nudge = '/Users/me/Downloads/daybook';
    expect(await checkClaudeRun(agents, launcher, task.id, nudge, nudge)).toMatchObject({ ok: false, reason: expect.stringContaining('is Nudge itself') });
    expect(await checkClaudeRun(agents, launcher, task.id, '', BILLING)).toMatchObject({ ok: false, reason: expect.stringContaining('Settings') });
    expect(launcher.runOnce).not.toHaveBeenCalled();
  });

  it('shows the ticket and the exact base revision, and refuses a done ticket', async () => {
    const { agents, task } = await ticket();
    const check = await checkClaudeRun(agents, fakeLauncher(), task.id, BILLING, `${BILLING}/`);
    expect(check).toMatchObject({ ok: true, task: { id: task.id, title: 'Billing: fix invoice rounding' }, preflight: { baseRevision: BASE, repoPath: `${BILLING}/` } });
    await agents.tasks.update(task.id, { status: 'completed', completedAt: '2026-12-17T10:00:00.000Z' });
    expect(await checkClaudeRun(agents, fakeLauncher(), task.id, BILLING, BILLING)).toMatchObject({ ok: false });
  });

  it('builds a prompt with the ticket, the revision and the limits', () => {
    const prompt = buildClaudePrompt({ title: 'Fix rounding', description: 'Round to cents.', notes: '' }, PREFLIGHT);
    expect(prompt).toContain('Ticket: Fix rounding');
    expect(prompt).toContain(BASE);
    expect(prompt).toContain('Do not commit, push, merge or run commands');
    expect(prompt).toContain('BLOCKED:');
    expect(folderProblem(BILLING, `${BILLING}//`)).toBeNull();
  });
});

describe('Run Claude once: after confirmation (fake launcher)', () => {
  it('runs once with the confirmed revision and records the diff on the original ticket, ticket unchanged', async () => {
    const { agents, task } = await ticket();
    const before = await snapshot(agents, task.id);
    const launcher = fakeLauncher();
    const result = await startClaudeRun(agents, launcher, { taskId: task.id, configured: BILLING, selected: BILLING, preflight: PREFLIGHT, timeoutSecs: 900 });
    expect(result).toMatchObject({ started: true, status: 'ready_for_review' });
    expect(launcher.runOnce).toHaveBeenCalledTimes(1);
    expect(vi.mocked(launcher.runOnce).mock.calls[0][0]).toMatchObject({ selected: BILLING, configured: BILLING, expectedBase: BASE, timeoutSecs: 900 });
    expect(vi.mocked(launcher.runOnce).mock.calls[0][0].prompt).toContain('Billing: fix invoice rounding');

    const [comment] = await agents.comments.listForTask(task.id);
    expect(comment).toMatchObject({ authorKind: 'agent', authorName: 'Claude', runId: null });
    expect(comment.body).toContain('proposed a change (not committed, not pushed)');
    expect(comment.body).toContain(`Base revision: ${BASE} (main)`);
    expect(comment.body).toContain('+total = round(amount, 2)');
    expect(comment.body).toContain('Full diff: /data/agent-runs/x.diff');
    expect((await agents.runs.listForTask(task.id))[0]).toMatchObject({ kind: 'claude_once', status: 'ready_for_review' });
    expect(await snapshot(agents, task.id)).toBe(before);
    expect((await agents.backup.exportAll()).tasks).toHaveLength(1);
  });

  it('records a blocker, and a failed launch, without retrying', async () => {
    const { agents, task } = await ticket();
    const blocked = fakeLauncher({ kind: 'blocked', message: 'BLOCKED: which rounding mode?', diffPreview: '', diffStat: '', diffPath: null });
    expect(await startClaudeRun(agents, blocked, { taskId: task.id, configured: BILLING, selected: BILLING, preflight: PREFLIGHT, timeoutSecs: 600 })).toMatchObject({ status: 'needs_input' });
    expect((await agents.comments.listForTask(task.id))[0].body).toContain('BLOCKED: which rounding mode?');

    const broken = fakeLauncher(new Error('The billing repo moved from 3f2c8a105b7e to 9a1b2c3d4e5f since you confirmed.'));
    expect(await startClaudeRun(agents, broken, { taskId: task.id, configured: BILLING, selected: BILLING, preflight: PREFLIGHT, timeoutSecs: 600 })).toMatchObject({ started: true, status: 'needs_input', outcome: null });
    expect(broken.runOnce).toHaveBeenCalledTimes(1);
    const comments = await agents.comments.listForTask(task.id);
    expect(comments.at(-1)?.body).toContain('Blocker: The billing repo moved');
    expect((await agents.tasks.get(task.id))?.status).toBe('pending');
  });

  it('a second start while a run is going does not launch again', async () => {
    const { agents, task } = await ticket();
    let release!: () => void;
    const slow = fakeLauncher();
    vi.mocked(slow.runOnce).mockImplementationOnce(() => new Promise((r) => (release = () => r({ kind: 'no_changes', message: 'Nothing to do.', diffStat: '', diffPreview: '', diffTruncated: false, diffPath: null, exitCode: 0, durationSecs: 1, worktreeRemoved: true }))));
    const confirmed = { taskId: task.id, configured: BILLING, selected: BILLING, preflight: PREFLIGHT, timeoutSecs: 600 };
    const first = startClaudeRun(agents, slow, confirmed);
    await new Promise((r) => setTimeout(r, 0));
    expect(await startClaudeRun(agents, slow, confirmed)).toEqual({ started: false, reason: 'A run is already in progress on this ticket.' });
    release();
    expect(await first).toMatchObject({ started: true, status: 'needs_input' });
    expect(slow.runOnce).toHaveBeenCalledTimes(1);
  });
});
