// Synthetic-only entry point: createFixture(), then runCycle(directory, request).
// The caller owns this private temporary directory and removes it after review.
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MAX_FIX_ATTEMPTS, type DryRunScenario } from '../../src/domain/dryRun.ts';
import type { Verdict } from '../../src/domain/buildTest.ts';

type Scenario = DryRunScenario | 'first_pass' | 'second_fix' | 'stale' | 'wrong_ticket'
  | 'wrong_run' | 'unchanged' | 'blocked' | 'timeout' | 'interrupt';
export interface Request {
  ticketId: string;
  runId: string;
  approved: boolean;
  synthetic: true;
  scenario: Scenario;
}
type Status = 'ready_for_review' | 'needs_input';
type Identity = Pick<Request, 'ticketId' | 'runId'>;
export interface CycleEvent extends Identity {
  attempt: number;
  role: 'developer' | 'qa' | 'coordinator';
  stage: 'build' | 'fix' | 'test' | 'retest' | 'handoff';
  revision: string;
  outcome: 'proposed' | Verdict | Status;
  evidence: string;
}
type Result = { status: Status; events: CycleEvent[]; replayed: boolean };
const limit = Math.min(2, MAX_FIX_ATTEMPTS);
const prefix = 'nudge-cycle-';
const database = 'synthetic.sqlite';
const scenarios: Scenario[] = ['first_pass', 'fix_passes', 'second_fix', 'fix_keeps_failing',
  'stale', 'wrong_ticket', 'wrong_run', 'unchanged', 'blocked', 'timeout', 'interrupt'];

export function createFixture(): string {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  const db = new DatabaseSync(join(dir, database));
  try {
    db.exec(`
      CREATE TABLE claims(ticket TEXT PRIMARY KEY, run TEXT UNIQUE, scenario TEXT, digest TEXT);
      CREATE TABLE events(ticket TEXT, run TEXT, attempt INTEGER, role TEXT, body TEXT,
        PRIMARY KEY(run, attempt, role));
    `);
  } finally { db.close(); }
  return dir;
}

function openFixture(dir: string) {
  const file = join(dir, database);
  if (dirname(dir) !== realpathSync(tmpdir()) || !/^nudge-cycle-[a-zA-Z0-9]{6}$/.test(basename(dir))
    || realpathSync(file) !== file || !lstatSync(file).isFile() || lstatSync(file).nlink !== 1)
    throw Error('Expected a private synthetic fixture');
  return new DatabaseSync(file);
}

// Bind a completed handoff to its entire ordered log. A crash before sealing
// leaves an uncertain claim. This detects corruption, not malicious DB writers.
const digest = (events: CycleEvent[]) => createHash('sha256').update(JSON.stringify(events)).digest('hex');
const full = /^[a-f0-9]{40}$/;
function sink(db: DatabaseSync, { ticketId, runId }: Identity) {
  function read(): CycleEvent[] {
    return db.prepare('SELECT body FROM events WHERE ticket=? AND run=? ORDER BY rowid')
      .all(ticketId, runId).map(row => JSON.parse(String(row.body)));
  }
  function append(event: CycleEvent) {
    if (event.ticketId !== ticketId || event.runId !== runId || !full.test(event.revision)
      || !event.evidence.trim() || event.evidence.length > 160) throw Error('Invalid fixture event');
    const body = JSON.stringify(event);
    const key = [runId, event.attempt, event.role] as const;
    const added = db.prepare('INSERT OR IGNORE INTO events(ticket,run,attempt,role,body) VALUES(?,?,?,?,?)')
      .run(ticketId, ...key, body);
    if (!added.changes && db.prepare('SELECT body FROM events WHERE run=? AND attempt=? AND role=?')
      .get(...key)?.body !== body) throw Error('Conflicting event');
  }
  return { read, append };
}

// The fixture specification is "return 42". A correction consumes the previous
// QA observation. QA sees only the frozen candidate, never the expected scenario.
type Candidate = Readonly<Identity & { revision: string; value: number }>;
function snapshot(id: Identity, value: number): Candidate {
  const revision = createHash('sha256').update('fixture-return-' + value).digest('hex').slice(0, 40);
  return Object.freeze({ ...id, revision, value });
}
function inspect(candidate: Candidate): Identity & { revision: string; verdict: Verdict; evidence: string; observed: number } {
  const { ticketId, runId, revision, value } = candidate;
  return { ticketId, runId, revision, observed: value, verdict: value === 42 ? 'verified' : 'failed',
    evidence: 'Expected 42, observed ' + value };
}

async function observe(candidate: Candidate, scenario: Scenario, attempt: number) {
  const report = inspect(candidate);
  if (scenario === 'wrong_ticket') report.ticketId = 'foreign';
  if (scenario === 'wrong_run') report.runId = 'foreign';
  if (scenario === 'stale' && attempt) report.revision = snapshot(candidate, 41).revision;
  if (scenario === 'blocked') return { ...report, verdict: 'blocked' as const, evidence: 'QA blocked' };
  if (scenario === 'timeout') return new Promise<never>(() => {});
  return report;
}

type Observation = Awaited<ReturnType<typeof observe>>;
export interface FixtureBuilder {
  build(id: Identity, attempt: number, previous?: Readonly<Observation>): Candidate;
}
export interface FixtureQA {
  test(candidate: Candidate, attempt: number): Promise<Observation>;
}

// Only local fakes are wired. No adapter, prompt or executable comes from a ticket.
function fakeBuilder(scenario: Scenario): FixtureBuilder {
  return {
    build(id, attempt, previous) {
      if (!previous) return snapshot(id, scenario === 'first_pass' ? 42 : 41);
      const delta = 42 - previous.observed;
      const miss = scenario === 'fix_keeps_failing' || (scenario === 'second_fix' && attempt === 1);
      const adjustment = scenario === 'unchanged' ? 0 : miss ? -1 : delta;
      return snapshot(id, previous.observed + adjustment);
    },
  };
}

function fakeQA(scenario: Scenario): FixtureQA {
  return { test: (candidate, attempt) => observe(candidate, scenario, attempt) };
}

export function runCycle(dir: string, request: Request) {
  return cycle(dir, request, false);
}

// Recovery cannot create a claim even if the original fixture was lost.
export function replayCycle(dir: string, request: Request) {
  return cycle(dir, request, true);
}

async function cycle(dir: string, request: Request, replayOnly: boolean): Promise<Result> {
  const refused: Result = { status: 'needs_input', events: [], replayed: false };
  const valid = (id: string) => typeof id === 'string' && /^fixture-[a-z0-9-]{1,48}$/.test(id);
  if (!request || request.approved !== true || request.synthetic !== true
    || !valid(request.ticketId) || !valid(request.runId) || !scenarios.includes(request.scenario)
    || Object.keys(request).sort().join() !== 'approved,runId,scenario,synthetic,ticketId') return refused;
  const { ticketId, runId, scenario } = request;
  const id = { ticketId, runId };
  const db = openFixture(dir);
  try {
    const log = sink(db, id);
    // A claim persists before any work. Only its creator can advance the cycle.
    const claim = !replayOnly && db.prepare('INSERT OR IGNORE INTO claims(ticket,run,scenario) VALUES(?,?,?)').run(ticketId, runId, scenario);
    if (!claim || !claim.changes) {
      const prior = db.prepare('SELECT digest FROM claims WHERE ticket=? AND run=? AND scenario=?')
        .get(ticketId, runId, scenario);
      if (!prior) return refused;
      const events = log.read();
      if (prior.digest === null) {
        // The owner may still be active. Never repair or advance its claim.
        // Older fixtures may contain a handoff written before a crash.
        const partial = events.filter(e => e.stage !== 'handoff' && e.role !== 'coordinator'
          && e.outcome !== 'verified' && e.outcome !== 'ready_for_review');
        return { ...refused, events: partial, replayed: true };
      }
      if (prior.digest !== digest(events)) return { ...refused, replayed: true };
      const last = events.at(-1);
      const status = last?.stage === 'handoff' && last.outcome === 'ready_for_review'
        ? 'ready_for_review' : 'needs_input';
      return { status, events, replayed: true };
    }
    const seen = new Set<string>();
    const developer = fakeBuilder(scenario);
    const qa = fakeQA(scenario);
    let previous: Observation | undefined;
    for (let attempt = 0; attempt <= limit; attempt++) {
      const candidate = developer.build(id, attempt, previous);
      const { value } = candidate;
      const base = { ...id, attempt, revision: candidate.revision };
      const finish = (status: Status, evidence: string): Result => {
        db.exec('BEGIN IMMEDIATE');
        try {
          log.append({ ...base, role: 'coordinator', stage: 'handoff', outcome: status, evidence });
          const events = log.read();
          const seal = db.prepare('UPDATE claims SET digest=? WHERE ticket=? AND run=? AND digest IS NULL')
            .run(digest(events), ticketId, runId);
          if (seal.changes !== 1) throw Error('Could not seal handoff');
          db.exec('COMMIT');
          return { status, events, replayed: false };
        } catch (error) {
          if (db.isTransaction) db.exec('ROLLBACK');
          throw error;
        }
      };
      if (seen.has(candidate.revision)) return finish('needs_input', 'Repeated candidate');
      seen.add(candidate.revision);
      log.append({ ...base, role: 'developer', stage: attempt ? 'fix' : 'build', outcome: 'proposed',
        evidence: attempt ? 'Correct return value to ' + value : 'Propose return value ' + value });
      if (scenario === 'interrupt') throw Error('Simulated interruption after proposal');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const report = await Promise.race([
        qa.test(candidate, attempt),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 100); }),
      ]).finally(() => clearTimeout(timer));
      const matches = report && report.ticketId === ticketId && report.runId === runId
        && report.revision === candidate.revision;
      const outcome = matches ? report.verdict : 'blocked';
      const evidence = matches ? report.evidence : report ? 'Mismatched QA evidence' : 'QA timeout';
      log.append({ ...base, role: 'qa', stage: attempt ? 'retest' : 'test', outcome, evidence });
      if (outcome === 'verified') return finish('ready_for_review', 'Human review required');
      if (outcome !== 'failed') return finish('needs_input', evidence);
      if (attempt >= limit) return finish('needs_input', 'Correction limit reached');
      if (!report) return finish('needs_input', 'Missing observation');
      previous = report;
    }
    return refused;
  } finally { db.close(); }
}
