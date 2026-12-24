import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { ACCOUNTS, PASSWORD, startStack } from '../../cloud-test/stack.mjs';
import { createFixture } from '../cycle.mts';
import { deliverCycle, pilot, type FixtureClaim } from './staging.mts';

const stack = await startStack();
const { db, control } = stack;
async function login(who: keyof typeof ACCOUNTS) {
  const client = createClient(stack.url, stack.key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email: ACCOUNTS[who].email, password: PASSWORD });
  if (error) throw error;
  return { client, token: data.session!.access_token };
}
function local(t: TestContext) {
  const dir = createFixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
try {
  const [owner, worker, member] = await Promise.all([login('owner'), login('worker'), login('one')]);
  const rpc = async (user: typeof owner, name: string, params: object) => {
    const reply = await user.client.rpc(name, params);
    if (reply.error) throw Error(reply.error.message);
    return reply.data;
  };
  for (const user of [ACCOUNTS.worker.id, ACCOUNTS.one.id]) {
    await rpc(owner, 'nudge_access_set', { p_user: user, p_workspace: 'agents', p_granted: true });
  }
  const grant = (p_enabled: boolean) => rpc(owner, 'nudge_runner_grant', {
    p_user: ACCOUNTS.worker.id, p_workspace: 'agents', p_enabled,
  });
  await grant(true);
  await db.query(await readFile(new URL('./staging.sql', import.meta.url), 'utf8'));
  const task = async (workspace_id = 'agents') => {
    const id = randomUUID();
    const { error } = await owner.client.from('nudge_tasks').insert({
      workspace_id, id, title: 'Synthetic cycle', week_start: '2026-12-21',
    });
    if (error) throw error;
    return id;
  };
  const approve = (p_task: string, project = pilot.p_project as string) => ({
    ...pilot, p_task, p_project: project, p_runner: ACCOUNTS.worker.id, p_request: randomUUID(),
  });
  async function claim(project?: string): Promise<FixtureClaim> {
    const args = approve(await task(), project);
    await rpc(owner, 'nudge_runner_approve', args);
    const result = await rpc(worker, 'nudge_runner_claim', { p_request: args.p_request });
    assert.equal(result.claimed, true);
    return { p_request: args.p_request, p_task: args.p_task, p_lease: result.leaseToken };
  }
  const comments = async (id: string) => {
    const { data, error } = await owner.client.from('nudge_comments').select('body,id')
      .eq('workspace_id', 'agents').eq('task_id', id).order('seq');
    if (error) throw error;
    return data;
  };
  const send = (c: FixtureClaim, p_events: unknown = null) => rpc(worker, 'fixture_cycle', { ...c, p_events });
  const run = (dir: string, c: FixtureClaim) => deliverCycle(dir, stack.url, worker.token, c);
  const probe = { p_request: randomUUID(), p_task: randomUUID(), p_lease: randomUUID(), p_events: null };
  for (let n = 0; n < 60; n++) {
    const { error } = await worker.client.rpc('fixture_cycle', probe);
    if (error?.code === '42501') break;
    if (n === 59) throw Error(JSON.stringify(error));
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  await test('lost commit reply, restart and concurrent redelivery preserve exactly five protected comments', async t => {
    const dir = local(t), c = await claim();
    let dropped = false;
    control.hook = (info: { path: string; body: string }) => {
      if (info.path === 'rpc/fixture_cycle' && JSON.parse(info.body).p_events) {
        dropped = true;
        return 'drop-reply';
      }
    };
    try { await assert.rejects(run(dir, c)); } finally { control.hook = null; }
    assert.ok(dropped);
    const original = await comments(c.p_task);
    assert.equal(original.length, 5);
    const [result, duplicate] = await Promise.all([run(dir, c), run(dir, c)]);
    assert.ok(result.replayed && result.deliveryReplayed && duplicate.deliveryReplayed);
    assert.deepEqual(await comments(c.p_task), original);
    const corrected = '701ca7dd46039735abf00db2aaa85ee6064f88a3';
    const expected = ['developer build proposed', 'qa test failed', 'developer fix proposed',
      'qa retest verified', 'coordinator handoff ready_for_review'];
    for (const [i, row] of original.entries()) {
      assert.ok(row.body.startsWith('[SYNTHETIC ' + (i + 1) + '/5] ' + expected[i]));
      assert.ok(row.body.includes(i < 2 ? pilot.p_revision : corrected));
      assert.ok(row.body.includes(result.events[i].runId.slice(8)));
    }
    const changed = await member.client.from('nudge_comments').update({ body: 'changed' }).eq('id', original[0].id);
    assert.ok(!changed.error || changed.error.code === '42501');
    assert.deepEqual(await comments(c.p_task), original);
    const state = await db.query(`select t.status, j.status as verifier from public.nudge_tasks t
      join nudge_private.runner_jobs j on j.workspace_id=t.workspace_id and j.task_id=t.id where j.request_id=$1`,
    [c.p_request]);
    assert.deepEqual(state.rows, [{ status: 'pending', verifier: 'blocked' }]);
    await assert.rejects(run(local(t), c), /Uncertain/);
  });

  await test('reject anonymous, owner, member, wrong space, lease, request, project and ticket', async t => {
    const c = await claim();
    const personal = await task('personal');
    await assert.rejects(rpc(owner, 'nudge_runner_approve', approve(personal)));
    await assert.rejects(rpc(member, 'nudge_runner_approve', approve(await task())));
    for (const token of ['', owner.token, member.token]) {
      await assert.rejects(deliverCycle(local(t), stack.url, token, c), /refused/);
    }
    for (const bad of [{ ...c, p_task: personal }, { ...c, p_task: await task() },
      { ...c, p_request: randomUUID() }, { ...c, p_lease: randomUUID() }, await claim('other')]) {
      await assert.rejects(send(bad));
    }
    await assert.rejects(send(c, []));
    assert.equal((await run(local(t), c)).deliveryReplayed, false);
  });

  await test('lost start reply never re-executes an uncertain phase', async t => {
    const c = await claim(), dir = local(t);
    control.hook = () => 'drop-reply';
    try { await assert.rejects(run(dir, c)); } finally { control.hook = null; }
    await assert.rejects(run(dir, c), /Uncertain/);
    assert.deepEqual(await comments(c.p_task), []);
  });

  await test('invalid evidence and stale or revoked leases cannot publish even a partial handoff', async t => {
    for (const fault of ['edited', 'expired', 'revoked']) {
      const c = await claim(), dir = local(t);
      let events: any[] = [];
      control.hook = (info: { body: string }) => {
        const body = JSON.parse(info.body);
        if (body.p_events) { events = body.p_events; return 'drop'; }
      };
      try { await assert.rejects(run(dir, c)); } finally { control.hook = null; }
      assert.equal(events.length, 5);
      for (const bad of [events.slice(1), [...events].reverse(), [...events, events[4]],
        ...[{ revision: pilot.p_revision }, { evidence: 'arbitrary' }, { runId: 'wrong' },
          { ticketId: 'wrong' }, { outcome: 'failed' }].map(change =>
          events.map((e, i) => i === 3 ? { ...e, ...change } : e))]) {
        await assert.rejects(send(c, bad), /Wrong synthetic transcript/);
      }
      assert.deepEqual(await comments(c.p_task), []);
      if (fault === 'edited') {
        const { error } = await owner.client.from('nudge_tasks').update({ title: 'Changed' })
          .eq('workspace_id', 'agents').eq('id', c.p_task);
        if (error) throw error;
      } else if (fault === 'expired') {
        await db.query('update nudge_private.runner_jobs set lease_until=now() where request_id=$1', [c.p_request]);
      } else await grant(false);
      await assert.rejects(send(c, events));
      await assert.rejects(run(dir, c), /refused/);
      assert.deepEqual(await comments(c.p_task), []);
    }
  });
} finally { await stack.stop(); }
