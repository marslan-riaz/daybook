import { describe, expect, it } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import type { Repositories } from '@/data/repositories/types';
import { MAX_FIX_ATTEMPTS, planDryRun, SIMULATED_PREFIX, STUB_CLAUDE, STUB_CODEX } from '@/domain/dryRun';
import { emptyDraft } from '@/domain/tasks';
import { runDryRun } from './dryRun';

// In-memory storage only; stub agents only (the plan is canned text, nothing is called).

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};
const noPause = async () => {};

async function openTicket() {
  const agents = createLocalRepositories(memoryStore(), 'daybook.dev.agents.v1');
  const task = await agents.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Billing: fix invoice rounding' });
  return { agents, task };
}
const snapshot = async (repos: Repositories, id: string) => JSON.stringify(await repos.tasks.get(id));

describe('dry run plan (stub agents)', () => {
  it('Claude proposes, Codex finds a failure, Claude fixes, Codex verifies: ready for review', () => {
    const plan = planDryRun('T', 'fix_passes');
    expect(plan.steps.map((s) => [s.agent, s.kind])).toEqual([
      [STUB_CLAUDE, 'propose'],
      [STUB_CODEX, 'check_failed'],
      [STUB_CLAUDE, 'fix'],
      [STUB_CODEX, 'verify_passed'],
    ]);
    expect(plan.outcome).toBe('ready_for_review');
    expect(plan.steps.every((s) => s.body.startsWith(SIMULATED_PREFIX))).toBe(true);
  });

  it('stops after two failed fix attempts at needs your input', () => {
    const plan = planDryRun('T', 'fix_keeps_failing');
    expect(plan.steps.map((s) => s.kind)).toEqual(['propose', 'check_failed', 'fix', 'verify_failed', 'fix', 'verify_failed', 'hand_back']);
    expect(plan.steps.filter((s) => s.kind === 'fix')).toHaveLength(MAX_FIX_ATTEMPTS);
    expect(MAX_FIX_ATTEMPTS).toBe(2);
    expect(plan.outcome).toBe('needs_input');
  });
});

describe('running a dry run on a ticket', () => {
  it('posts each step as a Simulated comment on the original ticket and ends ready for review, task untouched', async () => {
    const { agents, task } = await openTicket();
    const before = await snapshot(agents, task.id);
    const result = await runDryRun(agents, task.id, 'fix_passes', { pause: noPause });
    expect(result).toMatchObject({ started: true, outcome: 'ready_for_review' });

    const comments = await agents.comments.listForTask(task.id);
    expect(comments.map((c) => c.authorName)).toEqual([STUB_CLAUDE, STUB_CODEX, STUB_CLAUDE, STUB_CODEX]);
    expect(comments.every((c) => c.runId === (result.started && result.run.id) && c.body.startsWith('Simulated: '))).toBe(true);
    const [run] = await agents.runs.listForTask(task.id);
    expect(run).toMatchObject({ status: 'ready_for_review', kind: 'dry_run' });
    expect(run.finishedAt).not.toBeNull();
    // Same ticket, no new ticket, completion status and every field unchanged.
    expect(await snapshot(agents, task.id)).toBe(before);
    expect((await agents.backup.exportAll()).tasks).toHaveLength(1);
  });

  it('ends at needs your input when the fix fails twice, task untouched', async () => {
    const { agents, task } = await openTicket();
    const before = await snapshot(agents, task.id);
    const result = await runDryRun(agents, task.id, 'fix_keeps_failing', { pause: noPause });
    expect(result).toMatchObject({ started: true, outcome: 'needs_input' });
    const comments = await agents.comments.listForTask(task.id);
    expect(comments).toHaveLength(7);
    expect(comments.filter((c) => c.body.includes('Fix attempt'))).toHaveLength(2);
    expect(comments.at(-1)?.body).toContain('needs your input');
    expect((await agents.runs.listForTask(task.id))[0].status).toBe('needs_input');
    expect(await snapshot(agents, task.id)).toBe(before);
  });

  it('a second click while a run is going does not start a duplicate run', async () => {
    const { agents, task } = await openTicket();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = runDryRun(agents, task.id, 'fix_passes', { pause: () => gate });
    const second = await runDryRun(agents, task.id, 'fix_passes', { pause: noPause });
    expect(second).toEqual({ started: false, reason: 'A dry run is already running on this task.' });
    release();
    expect(await first).toMatchObject({ started: true });
    expect(await agents.runs.listForTask(task.id)).toHaveLength(1);
    expect(await agents.comments.listForTask(task.id)).toHaveLength(4);

    // Two clicks at the same moment: exactly one run starts.
    const both = await Promise.all([
      runDryRun(agents, task.id, 'fix_passes', { pause: noPause }),
      runDryRun(agents, task.id, 'fix_passes', { pause: noPause }),
    ]);
    expect(both.filter((r) => r.started)).toHaveLength(1);
    expect(await agents.runs.listForTask(task.id)).toHaveLength(2);
  });

  it('refuses a done ticket and a missing one, changing nothing', async () => {
    const { agents, task } = await openTicket();
    await agents.tasks.update(task.id, { status: 'completed', completedAt: '2026-12-17T10:00:00.000Z' });
    expect(await runDryRun(agents, task.id, 'fix_passes', { pause: noPause })).toMatchObject({ started: false });
    expect(await runDryRun(agents, 'missing', 'fix_passes', { pause: noPause })).toMatchObject({ started: false });
    expect(await agents.runs.listForTask(task.id)).toEqual([]);
    expect(await agents.comments.listForTask(task.id)).toEqual([]);
    expect((await agents.tasks.get(task.id))?.status).toBe('completed');
  });

  it('a run left running by a quit app does not block the ticket forever, and an error releases it', async () => {
    const { agents, task } = await openTicket();
    // A run the app never finished (it quit mid-run): it blocks a new run until it counts as stale.
    const stale = await agents.runs.start(task.id, 'dry_run', new Date(0).toISOString());
    expect(stale).not.toBeNull();
    expect(await runDryRun(agents, task.id, 'fix_passes', { pause: noPause })).toMatchObject({ started: false });
    const later = await agents.runs.start(task.id, 'dry_run', new Date(Date.now() + 60_000).toISOString());
    expect(later).not.toBeNull(); // the stale one was marked interrupted
    await agents.runs.finish(later!.id, 'interrupted');

    const failing = { ...agents, comments: { ...agents.comments, add: async () => Promise.reject(new Error('disk full')) } };
    await expect(runDryRun(failing, task.id, 'fix_passes', { pause: noPause })).rejects.toThrow('disk full');
    expect((await agents.runs.listForTask(task.id))[0].status).toBe('interrupted');
    expect(await runDryRun(agents, task.id, 'fix_passes', { pause: noPause })).toMatchObject({ started: true });
  });
});
