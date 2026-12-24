import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createFixture, runCycle, type Request } from './cycle.mts';

const request = (scenario: Request['scenario']): Request => ({
  ticketId: 'fixture-ticket', runId: 'fixture-run', approved: true, synthetic: true, scenario,
});
function fixture(t: TestContext) {
  const dir = createFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

for (const [scenario, attempts] of [['first_pass', 1], ['fix_passes', 2], ['second_fix', 3],
  ['fix_keeps_failing', 3]] as const) {
  test(scenario + ' pairs each proposal with independent QA and one handoff', async t => {
    const dir = fixture(t);
    const input = request(scenario);
    const result = await runCycle(dir, input);
    const exhausted = scenario === 'fix_keeps_failing';
    assert.equal(result.status, exhausted ? 'needs_input' : 'ready_for_review');
    const { events } = result;
    assert.equal(events.length, attempts * 2 + 1);
    assert.equal(new Set(events.map(e => e.revision)).size, attempts);
    for (const event of events) {
      assert.equal(event.runId, input.runId);
      assert.equal(event.ticketId, input.ticketId);
      assert.match(event.revision, /^[a-f0-9]{40}$/);
      assert.ok(event.evidence.length && event.evidence.length <= 160);
    }
    for (let i = 0; i < attempts; i++) {
      const [dev, qa] = events.slice(i * 2);
      assert.equal(dev.attempt, i);
      assert.equal(qa.attempt, i);
      assert.equal(dev.role, 'developer');
      assert.equal(dev.stage, i ? 'fix' : 'build');
      assert.equal(qa.role, 'qa');
      assert.equal(qa.stage, i ? 'retest' : 'test');
      assert.equal(qa.revision, dev.revision);
      assert.equal(qa.outcome, i === attempts - 1 && !exhausted ? 'verified' : 'failed');
    }
    assert.equal(events.at(-1)?.stage, 'handoff');
    assert.equal(events.at(-1)?.revision, events.at(-2)?.revision);
    assert.equal(events.at(-1)?.outcome, result.status);
    assert.deepEqual(await runCycle(dir, input), { ...result, replayed: true });
  });
}

for (const scenario of ['stale', 'wrong_ticket', 'wrong_run', 'unchanged', 'blocked', 'timeout'] as const) {
  test(scenario + ' cannot advance to review or spend another correction', async t => {
    const result = await runCycle(fixture(t), request(scenario));
    assert.equal(result.status, 'needs_input');
    assert.equal(result.events.length, scenario === 'stale' ? 5 : 3);
    assert.ok(!result.events.some(e => e.outcome === 'verified'));
    assert.match(result.events.at(-1)!.evidence, /Mismatched|Repeated|timeout|blocked/);
  });
}

test('refuse missing approval, non-fixtures and commands before claiming', async t => {
  const dir = fixture(t);
  const input = request('first_pass');
  for (const extra of [{ approved: false }, { synthetic: false }, { ticketId: '../a' },
    { command: 'ignored' }, { scenario: 'unknown' }]) {
    const result = await runCycle(dir, { ...input, ...extra } as Request);
    assert.equal(result.status, 'needs_input');
    assert.deepEqual(result.events, []);
  }
  assert.equal((await runCycle(dir, input)).replayed, false);
});

test('overlapping claims never duplicate events or rebind run, ticket or scenario', async t => {
  const dir = fixture(t);
  const input = request('fix_passes');
  const [owner, duplicate] = await Promise.all([runCycle(dir, input), runCycle(dir, input)]);
  assert.equal(duplicate.status, 'needs_input');
  assert.equal(duplicate.replayed, true);
  assert.equal(duplicate.events.length, 1);
  assert.equal(owner.events.length, 5);
  for (const change of [{ ticketId: 'fixture-other' }, { runId: 'fixture-other' }, request('first_pass')]) {
    assert.deepEqual((await runCycle(dir, { ...input, ...change })).events, []);
  }
  assert.deepEqual((await runCycle(dir, input)).events, owner.events);
});

test('reopening an interrupted claim never repeats an uncertain phase', async t => {
  const dir = fixture(t);
  const input = request('interrupt');
  await assert.rejects(runCycle(dir, input), /interruption/);
  const replay = await runCycle(dir, input);
  assert.equal(replay.status, 'needs_input');
  assert.equal(replay.replayed, true);
  assert.equal(replay.events.length, 1);
  assert.deepEqual(await runCycle(dir, input), replay);
});

test('a changed QA record invalidates a completed handoff without rerunning', async t => {
  const dir = fixture(t);
  const input = request('first_pass');
  assert.equal((await runCycle(dir, input)).status, 'ready_for_review');
  const db = new DatabaseSync(join(dir, 'synthetic.sqlite'));
  try {
    db.exec("UPDATE events SET body=json_set(body,'$.revision',lower(hex(zeroblob(20)))) WHERE role='qa'");
  } finally { db.close(); }
  assert.deepEqual(await runCycle(dir, input), { status: 'needs_input', events: [], replayed: true });
});

test('unsealed legacy success is hidden without rewriting the original log', async t => {
  const dir = fixture(t);
  const input = request('first_pass');
  await runCycle(dir, input);
  const db = new DatabaseSync(join(dir, 'synthetic.sqlite'));
  try {
    db.exec('UPDATE claims SET digest=NULL');
    const snapshot = () => db.prepare('SELECT * FROM events ORDER BY rowid').all();
    const before = snapshot();
    for (let i = 0; i < 2; i++) {
      const result = await runCycle(dir, input);
      assert.equal(result.status, 'needs_input');
      assert.equal(result.replayed, true);
      assert.deepEqual(result.events.map(e => e.outcome), ['proposed']);
    }
    assert.deepEqual(snapshot(), before);
    assert.equal(db.prepare('SELECT digest FROM claims').get()?.digest, null);
  } finally { db.close(); }
});

for (const failure of ["ABORT, 'seal refused'", 'IGNORE']) {
  test('terminal event rolls back when seal fails: ' + failure, async t => {
    const dir = fixture(t);
    const input = request('first_pass');
    const db = new DatabaseSync(join(dir, 'synthetic.sqlite'));
    try {
      db.exec(`CREATE TRIGGER reject_seal BEFORE UPDATE OF digest ON claims
        BEGIN SELECT RAISE(${failure}); END`);
      await assert.rejects(runCycle(dir, input), /seal/i);
      assert.equal(db.prepare('SELECT digest FROM claims').get()?.digest, null);
      const roles = () => db.prepare('SELECT role FROM events ORDER BY rowid').all().map(row => row.role);
      assert.deepEqual(roles(), ['developer', 'qa']);
      db.exec('DROP TRIGGER reject_seal');
      const replay = await runCycle(dir, input);
      assert.equal(replay.status, 'needs_input');
      assert.equal(replay.replayed, true);
      assert.deepEqual(replay.events.map(e => e.outcome), ['proposed']);
      assert.deepEqual(roles(), ['developer', 'qa']);
    } finally { db.close(); }
  });
}
