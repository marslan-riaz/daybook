import { describe, expect, it, vi } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import { accountRoute, accountsProblem, decideVerdict, type AccountStatus, type BuildSnapshot, type TestObservation } from '@/domain/buildTest';
import type { ClaudePreflight } from '@/domain/claudeRun';
import { emptyDraft } from '@/domain/tasks';
import type { BuilderAgent, TesterAgent } from '@/platform/buildTest';
import { startBuildAndTest } from './buildTest';

// Fake builder and tester only: no Claude, no Codex, no shell, no Git. In-memory storage.

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const REPO = '/Users/me/code/billing';
const BASE = 'a'.repeat(40);
const OTHER_BASE = 'b'.repeat(40);
const TREE = 'c'.repeat(40);
const BASE_TREE = 'd'.repeat(40);
const PREFLIGHT: ClaudePreflight = { repoPath: REPO, baseRevision: BASE, branch: 'main', subject: 'Last commit', hasUncommittedChanges: false };
const ACCOUNTS: AccountStatus[] = [
  { tool: 'claude', found: true, path: '/fake/claude', output: '{"loggedIn":true,"authMethod":"claude.ai","apiKeySource":null}', exitCode: 0 },
  { tool: 'codex', found: true, path: '/fake/codex', output: 'Logged in using ChatGPT', exitCode: 0 },
];

const snapshot = (over: Partial<BuildSnapshot> = {}): BuildSnapshot => ({
  runId: 'r',
  repoPath: REPO,
  baseRevision: BASE,
  tree: TREE,
  hasChanges: true,
  files: [{ status: 'M', path: 'src/invoice.ts' }, { status: 'A', path: 'tests/invoice.test.ts' }],
  patchStat: ' 2 files changed',
  patchPreview: '+new test',
  patchTruncated: false,
  patchPath: '/data/agent-runs/r/proposed.patch',
  builder: { message: 'Added PDF line mapping.', exitCode: 0, timedOut: false, durationSecs: 60 },
  worktreeRemoved: true,
  ...over,
});

const report = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    verdict: 'pass',
    repoPath: REPO,
    baseRevision: BASE,
    snapshotTree: TREE,
    summary: 'All four acceptance tests pass.',
    commands: [
      { command: 'npm test', exitCode: 0, output: '# pass 22\n# fail 0' },
      { command: 'npm run typecheck', exitCode: 0, output: '' },
    ],
    ...over,
  });

const observation = (over: Partial<TestObservation> = {}): TestObservation => ({
  repoPath: REPO,
  baseRevision: BASE,
  appliedTree: TREE,
  headBefore: BASE,
  headAfter: BASE,
  tampered: [],
  added: [],
  notStarted: null,
  tester: { message: 'done', exitCode: 0, timedOut: false, durationSecs: 90 },
  report: report(),
  worktreeRemoved: true,
  ...over,
});

function agents(snap: BuildSnapshot | Error = snapshot(), seen: TestObservation | Error = observation()) {
  const builder: BuilderAgent = { id: 'claude', label: 'Claude', build: vi.fn(async () => (snap instanceof Error ? Promise.reject(snap) : snap)) };
  const tester: TesterAgent = { id: 'codex', label: 'Codex', test: vi.fn(async () => (seen instanceof Error ? Promise.reject(seen) : seen)) };
  return { builder, tester };
}

async function ticket() {
  const repos = createLocalRepositories(memoryStore(), 'daybook.dev.agents.v1');
  const task = await repos.tasks.create({
    ...emptyDraft('2026-12-17'),
    title: 'Billing reconciliation: read the first synthetic PDF',
    description: 'Acceptance: 16 + 20 hours -> AED 400 underbilled.',
  });
  return { repos, task };
}

const confirm = (taskId: string, over: Record<string, unknown> = {}) => ({
  taskId,
  configured: REPO,
  selected: REPO,
  preflight: PREFLIGHT,
  accounts: ACCOUNTS,
  timeoutSecs: 900,
  ...over,
});

describe('build and test: the handoff (fake builder and tester)', () => {
  it('hands the tester the original requirements and Claude’s exact proposal, and posts Verified with evidence', async () => {
    const { repos, task } = await ticket();
    const before = JSON.stringify(await repos.tasks.get(task.id));
    const { builder, tester } = agents();
    const result = await startBuildAndTest(repos, builder, tester, confirm(task.id));

    expect(result).toMatchObject({ started: true, verdict: 'verified', reasons: [] });
    expect(builder.build).toHaveBeenCalledTimes(1);
    expect(tester.test).toHaveBeenCalledTimes(1);
    const handoff = vi.mocked(tester.test).mock.calls[0]![0];
    expect(handoff).toMatchObject({ expectedTree: TREE, expectedBase: BASE, selected: REPO, configured: REPO });
    expect(handoff.ticket).toContain('Acceptance: 16 + 20 hours -> AED 400 underbilled.');
    expect(handoff.ticket).toContain(task.id);
    expect(handoff.prompt).toContain(`tree ${TREE}`);
    expect(handoff.prompt).toContain('A tests/invoice.test.ts');
    expect(handoff.prompt).toContain('Do not edit, delete or rename any existing or proposed file');

    const [comment] = await repos.comments.listForTask(task.id);
    expect(comment!.authorName).toBe('Nudge verifier');
    expect(comment!.body).toContain('Build and test: Verified.');
    expect(comment!.body).toContain('`npm test` exit 0');
    expect(comment!.body).toContain('# pass 22');
    expect(comment!.body).toContain(`Base revision: ${BASE}`);
    expect((await repos.runs.listForTask(task.id))[0]).toMatchObject({ kind: 'build_and_test', status: 'ready_for_review' });
    // The original ticket only: unchanged, and no QA ticket.
    expect(JSON.stringify(await repos.tasks.get(task.id))).toBe(before);
    expect((await repos.backup.exportAll()).tasks).toHaveLength(1);
  });

  it('a passing report for the wrong repo, revision or change can never count as Verified', async () => {
    const cases: [string, TestObservation][] = [
      ['report names another repo', observation({ report: report({ repoPath: '/Users/me/code/other' }) })],
      ['report names another revision', observation({ report: report({ baseRevision: OTHER_BASE }) })],
      ['report names another change', observation({ report: report({ snapshotTree: BASE_TREE }) })],
      ['tester worked in another repo', observation({ repoPath: '/Users/me/code/other' })],
      ['tester checkout at another revision', observation({ headBefore: OTHER_BASE, baseRevision: OTHER_BASE })],
      ['tester tested the base, not the change', observation({ appliedTree: BASE_TREE })],
    ];
    for (const [name, seen] of cases) {
      const { repos, task } = await ticket();
      const { builder, tester } = agents(snapshot(), seen);
      const result = await startBuildAndTest(repos, builder, tester, confirm(task.id));
      expect(result, name).toMatchObject({ started: true, verdict: 'blocked' });
      const [comment] = await repos.comments.listForTask(task.id);
      expect(comment!.body, name).toContain('Build and test: Blocked.');
      expect((await repos.runs.listForTask(task.id))[0]!.status, name).toBe('needs_input');
    }
    // A proposal built for another revision cannot be verified either.
    expect(decideVerdict({ repoPath: REPO, baseRevision: BASE }, snapshot({ baseRevision: OTHER_BASE }), observation()).verdict).toBe('blocked');
  });

  it('posts Failed with the failing evidence when the tests fail', async () => {
    const { repos, task } = await ticket();
    const failing = report({ verdict: 'fail', commands: [{ command: 'npm test', exitCode: 1, output: 'not ok 3 - replacing 20 with 21' }] });
    const { builder, tester } = agents(snapshot(), observation({ report: failing }));
    expect(await startBuildAndTest(repos, builder, tester, confirm(task.id))).toMatchObject({ verdict: 'failed' });
    const [comment] = await repos.comments.listForTask(task.id);
    expect(comment!.body).toContain('Build and test: Failed.');
    expect(comment!.body).toContain('not ok 3 - replacing 20 with 21');
  });

  it('blocks when the tester edits the proposed code, commits, times out or leaves no evidence', async () => {
    const cases: TestObservation[] = [
      observation({ tampered: [{ status: 'M', path: 'src/invoice.ts' }] }),
      observation({ headAfter: 'e'.repeat(40) }),
      observation({ tester: { message: 'Stopped', exitCode: null, timedOut: true, durationSecs: 900 } }),
      observation({ report: null }),
      observation({ report: report({ commands: [] }) }),
      observation({ report: report({ verdict: 'pass', commands: [{ command: 'npm test', exitCode: 1, output: '' }] }) }),
      observation({ report: report({ verdict: 'blocked', summary: 'npm install failed offline' }) }),
      observation({ notStarted: 'The proposed patch did not apply', appliedTree: BASE_TREE, tester: null, report: null, headAfter: null }),
    ];
    for (const seen of cases) {
      expect(decideVerdict({ repoPath: REPO, baseRevision: BASE }, snapshot(), seen).verdict).toBe('blocked');
    }
  });

  it('never tests when the builder proposed nothing or failed, and never retries', async () => {
    for (const snap of [snapshot({ hasChanges: false }), snapshot({ builder: { message: 'x', exitCode: 1, timedOut: false, durationSecs: 1 } }), new Error('claude not found')]) {
      const { repos, task } = await ticket();
      const { builder, tester } = agents(snap);
      expect(await startBuildAndTest(repos, builder, tester, confirm(task.id))).toMatchObject({ verdict: 'blocked' });
      expect(tester.test).not.toHaveBeenCalled();
      expect(builder.build).toHaveBeenCalledTimes(1);
    }
    const { repos, task } = await ticket();
    const { builder, tester } = agents(snapshot(), new Error('codex crashed'));
    const result = await startBuildAndTest(repos, builder, tester, confirm(task.id));
    expect(result).toMatchObject({ verdict: 'blocked' });
    expect(tester.test).toHaveBeenCalledTimes(1);
    expect((await repos.comments.listForTask(task.id))[0]!.body).toContain('Codex could not run: codex crashed');
  });

  it('refuses before anything runs: wrong folder, API-key or signed-out accounts, a second run', async () => {
    const { repos, task } = await ticket();
    const { builder, tester } = agents();
    expect(await startBuildAndTest(repos, builder, tester, confirm(task.id, { selected: '/Users/me/code/other' }))).toMatchObject({ started: false });
    const apiKey: AccountStatus = { tool: 'codex', found: true, path: '/fake/codex', output: 'Logged in using an API key - sk-***', exitCode: 0 };
    expect(await startBuildAndTest(repos, builder, tester, confirm(task.id, { accounts: [ACCOUNTS[0]!, apiKey] }))).toMatchObject({
      started: false,
      reason: expect.stringContaining('no API-key fallback'),
    });
    expect(await startBuildAndTest(repos, builder, tester, confirm(task.id, { accounts: [ACCOUNTS[0]!] }))).toMatchObject({ started: false });
    expect(builder.build).not.toHaveBeenCalled();

    let release!: () => void;
    vi.mocked(builder.build).mockImplementationOnce(() => new Promise((r) => (release = () => r(snapshot()))));
    const first = startBuildAndTest(repos, builder, tester, confirm(task.id));
    await new Promise((r) => setTimeout(r, 0));
    expect(await startBuildAndTest(repos, builder, tester, confirm(task.id))).toEqual({ started: false, reason: 'A run is already in progress on this ticket.' });
    release();
    expect(await first).toMatchObject({ verdict: 'verified' });
    expect(builder.build).toHaveBeenCalledTimes(1);
  });
});

describe('account routes', () => {
  it('reads subscription, API key, signed out and missing from the tools’ own status', () => {
    const s = (output: string, found = true): AccountStatus => ({ tool: 't', found, path: null, output, exitCode: 0 });
    expect(accountRoute(s('{"loggedIn":true,"authMethod":"claude.ai","apiKeySource":null}'))).toBe('subscription');
    expect(accountRoute(s('{"loggedIn":true,"apiKeySource":"ANTHROPIC_API_KEY"}'))).toBe('api-key');
    expect(accountRoute(s('Logged in using ChatGPT'))).toBe('subscription');
    expect(accountRoute(s('Logged in using an API key - sk-***'))).toBe('api-key');
    expect(accountRoute(s('Not logged in'))).toBe('not-signed-in');
    expect(accountRoute(s('', false))).toBe('missing');
    expect(accountRoute(s('something else'))).toBe('unknown');
    expect(accountsProblem(ACCOUNTS, ['claude', 'codex'])).toBeNull();
  });
});
