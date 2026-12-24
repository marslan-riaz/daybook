// The worker's own state handling against a scripted server. The real SQL is covered by queue.test.mts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Config, Request } from './runner.mts';
import { runApprovedOnce, runNextApproved, type RpcClient } from './worker.mts';
import { markSynthetic, unconfined } from './testing/unconfined.mts';

const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const fixture = await mkdtemp(path.join(tmpdir(), 'nudge-worker-fixture-'));
test.after(() => rm(fixture, { recursive: true, force: true }));
await markSynthetic(fixture);
const repo = path.join(fixture, 'repo');
await mkdir(repo);
const g = (...args: string[]) => execFileSync(git, ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
g('init', '-q'); g('config', 'user.email', 'synthetic@example.invalid'); g('config', 'user.name', 'Synthetic');
await writeFile(path.join(repo, 'a.txt'), 'a'); g('add', '.'); g('commit', '-qm', 'fixture');
const revision = g('rev-parse', 'HEAD');
const isolation = unconfined;

interface Job { status: string; lease: string; started: boolean; submission?: string; refuse?: string }
type Hook = (name: string, id: string) => 'lost' | 'lost-reply' | undefined;

/** A fresh worker folder and server. Each executed job appends one line to `log`. */
async function scenario(count: number) {
  const name = randomUUID().slice(0, 8);
  const [runRoot, workRoot, log] = ['state', 'work', 'log'].map((n) => path.join(fixture, `${n}-${name}`));
  await mkdir(runRoot); await mkdir(workRoot);
  const script = `require('fs').appendFileSync(${JSON.stringify(log)},'ran\\n')`;
  const config: Config = { git, runRoot, workRoot, projects: { demo: { repo, profiles: { quick: { commands: [{ program: process.execPath, args: ['-e', script], timeoutMs: 10_000 }] } } } } };
  // In the order the worker reads its folders.
  const ids = Array.from({ length: count }, () => randomUUID()).sort();
  const jobs = new Map<string, Job>(ids.map((id) => [id, { status: 'queued', lease: randomUUID(), started: false }]));
  const calls: string[] = [];
  const server: { hook?: Hook } = {};
  const request = (id: string): Request => ({ version: 1, ticketId: 'ticket', requestId: id, project: 'demo', revision, profile: 'quick', approval: 'approved' });
  const claim = (id: string, leaseMs = 1_800_000) => ({ status: 'running', claimed: true, leaseToken: jobs.get(id)!.lease, leaseUntil: new Date(Date.now() + leaseMs).toISOString(), request: request(id) });
  const answer = (fn: string, args: any): { data: any; error: any } => {
    const ok = (data: unknown) => ({ data, error: null });
    if (fn === 'nudge_runner_next') return ok(ids.find((id) => jobs.get(id)!.status === 'queued') ?? null);
    const job = jobs.get(args.p_request)!;
    if (fn === 'nudge_runner_claim') {
      if (job.status !== 'queued') return ok({ status: job.status, claimed: false });
      job.status = 'running';
      return ok(claim(args.p_request));
    }
    if (fn === 'nudge_runner_begin') {
      if (job.refuse || job.started || job.status !== 'running') return ok({ permitted: false, reason: job.refuse ?? 'not_running' });
      job.started = true;
      return ok({ permitted: true, request: request(args.p_request) });
    }
    assert.equal(fn, 'nudge_runner_finish');
    const submission = JSON.stringify([args.p_status, args.p_evidence]);
    if (job.refuse || args.p_lease !== job.lease) return { data: null, error: { code: 'NR001', message: 'Unauthorized runner result' } };
    if (job.submission === submission) return ok({ status: job.status, replayed: true });
    job.submission = submission;
    job.status = args.p_status;
    return ok({ status: job.status, replayed: false });
  };
  const client: RpcClient = {
    async rpc(fn, args) {
      const id = String(args.p_request ?? '');
      calls.push(fn.replace('nudge_runner_', ''));
      const fate = server.hook?.(fn.replace('nudge_runner_', ''), id);
      const lost = { data: null, error: { code: '', message: 'fetch failed' } };
      if (fate === 'lost') return lost;
      const reply = answer(fn, args);
      return fate === 'lost-reply' ? lost : reply;
    },
  };
  return {
    config, ids, jobs, calls, server, client, request, claim,
    next: () => runNextApproved(client, config, { isolation }),
    once: (id: string) => runApprovedOnce(client, id, config, { isolation }),
    runs: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0),
    files: (folder: string) => readdir(path.join(runRoot, folder)),
    /** A claim left on disk by an earlier call. */
    async leave(id: string, value: unknown) {
      jobs.get(id)!.status = 'running';
      await mkdir(path.join(runRoot, 'claims'), { recursive: true });
      await writeFile(path.join(runRoot, 'claims', `${id}.json`), typeof value === 'string' ? value : JSON.stringify(value));
    },
  };
}

test('without a permitted isolation backend nothing is claimed', async () => {
  const s = await scenario(1);
  await assert.rejects(runNextApproved(s.client, s.config, {} as never), /No verified isolation/);
  await assert.rejects(runApprovedOnce(s.client, s.ids[0], s.config, { isolation: { ...unconfined, kind: 'os-enforced' } }), /No verified isolation/);
  assert.deepEqual(s.calls, []);
});

test('permission is asked before every run, and one call runs one job', async () => {
  const s = await scenario(2);
  assert.equal((await s.next()).status, 'verified');
  assert.deepEqual(s.calls, ['next', 'claim', 'begin', 'finish']);
  assert.equal(s.runs(), 1);
  assert.equal((await s.next()).requestId, s.ids[1]);
  assert.equal((await s.next()).status, 'waiting');
  assert.equal(s.runs(), 2);
});

test('a stored claim that was revoked never runs and does not hold up other work', async () => {
  const s = await scenario(2);
  await s.leave(s.ids[0], s.claim(s.ids[0]));
  s.jobs.get(s.ids[0])!.refuse = 'not_authorized';
  const result = await s.next();
  assert.equal(result.requestId, s.ids[1]);
  assert.equal(result.status, 'verified');
  assert.equal(s.runs(), 1);
  assert.deepEqual(await s.files('quarantine'), [`${s.ids[0]}.json`]);
  assert.deepEqual(await s.files('claims'), []);
  // Final, even when the server would allow it again.
  s.jobs.get(s.ids[0])!.refuse = undefined;
  assert.equal((await s.once(s.ids[0])).status, 'blocked');
  assert.equal(s.runs(), 1);
});

test('expired, unreadable and mismatched claims are set aside without asking to run them', async () => {
  const s = await scenario(4);
  await s.leave(s.ids[0], s.claim(s.ids[0], -1000));
  await s.leave(s.ids[1], '{not json');
  await s.leave(s.ids[2], { ...s.claim(s.ids[2]), request: s.request(s.ids[0]) });
  assert.equal((await s.next()).requestId, s.ids[3]);
  assert.equal(s.calls.filter((c) => c === 'begin').length, 1);
  assert.equal((await s.files('quarantine')).length, 3);
  assert.equal(s.runs(), 1);
});

test('a run interrupted without a result is never repeated and does not block', async () => {
  const s = await scenario(2);
  await s.leave(s.ids[0], s.claim(s.ids[0]));
  await mkdir(path.join(s.config.runRoot, 'runs', s.ids[0]), { recursive: true });
  assert.equal((await s.next()).requestId, s.ids[1]);
  assert.equal((await s.once(s.ids[0])).status, 'running');
  assert.equal(s.runs(), 1);
});

test('a valid stored claim is continued after asking again', async () => {
  const s = await scenario(1);
  await s.leave(s.ids[0], s.claim(s.ids[0]));
  assert.equal((await s.next()).status, 'verified');
  assert.deepEqual(s.calls, ['begin', 'finish']);
});

for (const fate of ['lost', 'lost-reply'] as const) {
  test(`a receipt is sent again after its delivery is ${fate}, without running again`, async () => {
    const s = await scenario(2);
    s.server.hook = (name, id) => (name === 'finish' && id === s.ids[0] ? fate : undefined);
    assert.equal((await s.next()).status, 'undelivered');
    // Still undeliverable: other work goes on.
    assert.equal((await s.next()).requestId, s.ids[1]);
    s.server.hook = undefined;
    const sent = await s.next();
    assert.deepEqual([sent.requestId, sent.status, sent.replayed], [s.ids[0], 'verified', fate === 'lost-reply']);
    assert.equal(s.runs(), 2);
    assert.equal((await s.once(s.ids[0])).replayed, true);
    assert.deepEqual(await s.files('outbox'), []);
  });
}

test('a receipt the server refuses is set aside and not sent again', async () => {
  const s = await scenario(1);
  s.server.hook = (name, id) => { if (name === 'finish') s.jobs.get(id)!.refuse = 'not_authorized'; return undefined; };
  assert.equal((await s.next()).status, 'blocked');
  assert.equal((await s.next()).status, 'waiting');
  assert.equal(s.calls.filter((c) => c === 'finish').length, 1);
  assert.equal((await s.files('quarantine')).length, 1);
});

test('when the permission reply is lost the job is reported blocked, not run', async () => {
  const s = await scenario(1);
  s.server.hook = (name) => (name === 'begin' ? 'lost-reply' : undefined);
  assert.equal((await s.next()).status, 'blocked');
  assert.equal(s.runs(), 0);
  assert.equal(s.jobs.get(s.ids[0])!.status, 'blocked');
});

// Independent reviewer regression: refusal of a receipt must not reset the one-job budget.
test('review: receipt refusal after an executed job does not permit a second job in the same call', async () => {
  const s = await scenario(2);
  s.server.hook = (name, id) => {
    if (name === 'finish' && id === s.ids[0]) s.jobs.get(id)!.refuse = 'not_authorized';
    return undefined;
  };
  const outcome = await s.next();
  assert.equal(s.runs(), 1, 'one invocation may execute at most one job');
  assert.equal(outcome.status, 'blocked');
  assert.equal(outcome.requestId, s.ids[0]);
  assert.equal(s.jobs.get(s.ids[1])!.status, 'queued');
});

test('review: refusal of a recovered claim result also uses the one-job budget', async () => {
  const s = await scenario(2);
  await s.leave(s.ids[0], s.claim(s.ids[0]));
  s.server.hook = (name, id) => {
    if (name === 'finish' && id === s.ids[0]) s.jobs.get(id)!.refuse = 'not_authorized';
    return undefined;
  };
  const first = await s.next();
  assert.equal(first.status, 'blocked');
  assert.equal(first.requestId, s.ids[0]);
  assert.equal(s.runs(), 1);
  assert.equal(s.jobs.get(s.ids[1])!.status, 'queued');
  assert.equal((await s.next()).requestId, s.ids[1]);
  assert.equal(s.runs(), 2);
});
