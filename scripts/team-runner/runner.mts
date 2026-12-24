/**
 * Nudge Team: local, one-shot deterministic verification pilot. No AI calls.
 * The checkout made here protects the owner's working copy from generated files. It does not confine
 * the code: commands run only through an isolation backend (isolation.mts), and none is verified yet.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmBoundary, contains, requireBackend, type IsolationBackend, type IsolationPolicy } from './isolation.mts';
import { spawnBounded, type ProcessResult } from './process.mts';

export interface Profile { commands: { program: string; args: string[]; timeoutMs: number }[] }
export interface Project { repo: string; profiles: Record<string, Profile> }
export interface Config {
  projects: Record<string, Project>;
  /** Claims, receipts and results. Executed code must never reach it. */
  runRoot: string;
  /** Disposable checkouts, where the code runs. Must be apart from `runRoot`. */
  workRoot: string;
  git: string;
}
export interface Request { version: 1; ticketId: string; requestId: string; project: string; revision: string; profile: string; approval: 'approved' }
interface Step extends ProcessResult { command: string[] }
export interface Result {
  version: 1; request: Request; status: 'running' | 'verified' | 'failed' | 'blocked'; startedAt: string; finishedAt?: string;
  testedRevision?: string; steps: Step[]; reason?: string; worktreeRemoved?: boolean;
  /** Set when permission to run was refused, so no command was started. */
  denied?: string;
}
export type Permission = { permitted: true } | { permitted: false; reason: string };
export interface VerifyOptions {
  isolation: IsolationBackend;
  /** Asked once, after the checkout is ready and immediately before the first command. */
  authorize(neededSeconds: number): Promise<Permission>;
}
/** The same request was already started on this machine and has no final result. */
export class RunUnfinished extends Error {}

export const isId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(s);
const own = <T,>(o: Record<string, T>, key: string): T | undefined => (Object.hasOwn(o, key) ? o[key] : undefined);
export const requestDigest = (r: Request) =>
  createHash('sha256').update(JSON.stringify([r.version, r.ticketId, r.requestId, r.project, r.revision, r.profile, r.approval])).digest('hex');

export function validRequest(value: unknown): value is Request {
  const r = value as Request;
  return !!r && typeof r === 'object' && r.version === 1 && isId(r.ticketId) && isId(r.requestId) && isId(r.project) && isId(r.profile)
    && typeof r.revision === 'string' && /^[0-9a-f]{40}$/.test(r.revision) && r.approval === 'approved' && Object.keys(r).length === 7;
}
export function validProfile(value: unknown): value is Profile {
  const commands = (value as Profile | undefined)?.commands;
  return Array.isArray(commands) && commands.length > 0 && commands.length <= 12
    && commands.every((c) => !!c && typeof c.program === 'string' && path.isAbsolute(c.program)
      && Array.isArray(c.args) && c.args.every((a) => typeof a === 'string' && a.length <= 4096)
      && Number.isInteger(c.timeoutMs) && c.timeoutMs > 0 && c.timeoutMs <= 600_000)
    && commands.reduce((total, c) => total + c.timeoutMs, 0) <= 1_200_000;
}

/** Real paths of the two folders, which must not contain one another. */
export async function roots(config: Config): Promise<{ runRoot: string; workRoot: string }> {
  if (![config.runRoot, config.workRoot].every((p) => typeof p === 'string' && path.isAbsolute(p))) throw new Error('runRoot and workRoot must be absolute paths.');
  const [runRoot, workRoot] = await Promise.all([realpath(config.runRoot), realpath(config.workRoot)]);
  if (contains(runRoot, workRoot) || contains(workRoot, runRoot)) throw new Error('Worker state and checkouts must be in separate folders.');
  return { runRoot, workRoot };
}

async function persist(dir: string, record: Result) {
  const tmp = path.join(dir, `result-${process.pid}.tmp`);
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, path.join(dir, 'result.json'));
}

/** What this machine already did for a request. Never starts anything. */
export async function localRun(config: Config, request: Request): Promise<Result | 'none' | 'unfinished'> {
  const dir = path.join((await roots(config)).runRoot, 'runs', request.requestId);
  let text: string;
  try { text = await readFile(path.join(dir, 'result.json'), 'utf8'); }
  catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
    return (await stat(dir).catch(() => null)) ? 'unfinished' : 'none';
  }
  const prior = JSON.parse(text) as Result;
  if (!validRequest(prior.request) || requestDigest(prior.request) !== requestDigest(request)) throw new Error('Rejected: existing request ID has different immutable fields.');
  return prior.status === 'running' ? 'unfinished' : prior;
}

export async function verify(config: Config, input: unknown, options: VerifyOptions): Promise<{ replayed: boolean; result: Result }> {
  if (!validRequest(input)) throw new Error('Rejected: invalid or unapproved request.');
  if (typeof options?.authorize !== 'function') throw new Error('Rejected: no authorization check supplied.');
  const request = input;
  const { runRoot, workRoot } = await roots(config);
  const isolation = await requireBackend(options.isolation, [runRoot, workRoot]);
  const state = path.join(runRoot, 'runs');
  await mkdir(state, { recursive: true, mode: 0o700 });
  const claim = path.join(state, request.requestId);
  const record: Result = { version: 1, request, status: 'running', startedAt: new Date().toISOString(), steps: [] };
  // Exclusive directory creation claims exactly one execution per request on this host.
  try { await mkdir(claim, { mode: 0o700 }); }
  catch (e: any) {
    if (e.code !== 'EEXIST') throw e;
    const prior = await localRun(config, request);
    if (typeof prior === 'string') throw new RunUnfinished('Request claim already exists; review its state. It will not be rerun automatically.');
    return { replayed: true, result: prior };
  }
  await persist(claim, record);
  let work: string | undefined;
  try {
    const project = own(config.projects, request.project);
    const profile = project && own(project.profiles, request.profile);
    if (!project || !validProfile(profile)) throw new Error('Project/profile is not locally registered.');
    if (!path.isAbsolute(config.git)) throw new Error('Git executable must be locally registered by absolute path.');
    const repo = await realpath(project.repo);
    if (!(await stat(repo)).isDirectory()) throw new Error('Registered repo is not a directory.');
    if ([runRoot, workRoot].some((dir) => contains(repo, dir) || contains(dir, repo))) throw new Error('The repository must be apart from the worker folders.');
    await requireBackend(isolation, [runRoot, workRoot, repo]);

    // Git itself runs outside the boundary, on files only: no hooks, no templates, no remote.
    const git = (args: string[], timeoutMs: number) => spawnBounded(config.git, ['-c', 'core.hooksPath=/dev/null', ...args], runRoot, timeoutMs);
    const top = await git(['-C', repo, 'rev-parse', '--show-toplevel'], 10_000);
    if (top.exitCode !== 0 || await realpath(top.stdout.trim()) !== repo) throw new Error('Registered repository is not the Git root.');
    const revision = await git(['-C', repo, 'rev-parse', '--verify', `${request.revision}^{commit}`], 10_000);
    if (revision.exitCode !== 0 || revision.stdout.trim() !== request.revision) throw new Error('Approved commit is missing or invalid.');
    work = await mkdtemp(path.join(workRoot, 'checkout-'));
    const checkout = path.join(work, 'repo');
    const clone = await git(['clone', '--no-local', '--no-checkout', '--template=', '--', repo, checkout], 120_000);
    if (clone.exitCode !== 0) throw new Error(`Checkout preparation failed: ${clone.stderr}`);
    const detached = await git(['-C', checkout, 'checkout', '--detach', request.revision], 30_000);
    if (detached.exitCode !== 0) throw new Error('Approved commit not reachable in the checkout.');
    const actual = await git(['-C', checkout, 'rev-parse', 'HEAD'], 10_000);
    if (actual.exitCode !== 0 || actual.stdout.trim() !== request.revision) throw new Error('Revision mismatch.');
    record.testedRevision = actual.stdout.trim();

    const policy: IsolationPolicy = { checkout, denied: [runRoot, repo], network: 'none' };
    await confirmBoundary(isolation, policy);
    // Last, so nothing slow sits between the permission and its use. The minute covers cleanup.
    const needed = Math.ceil(profile.commands.reduce((total, c) => total + c.timeoutMs, 0) / 1000) + 60;
    let permission: Permission;
    try { permission = await options.authorize(needed); }
    catch { throw new Error('Permission to run could not be confirmed. Nothing was run.'); }
    if (permission?.permitted !== true) {
      record.denied = permission?.reason ?? 'refused';
      throw new Error('Permission to run was refused. Nothing was run.');
    }

    for (const c of profile.commands) {
      const step: Step = { command: [c.program, ...c.args], ...await isolation.run(policy, c) };
      record.steps.push(step);
      await persist(claim, record);
      if (step.timedOut || step.exitCode === null) {
        record.status = 'blocked';
        record.reason = step.timedOut ? 'Test timed out.' : 'Test executable unavailable.';
        break;
      }
      if (step.exitCode !== 0) { record.status = 'failed'; record.reason = 'Registered test command failed.'; break; }
    }
    if (record.status === 'running') record.status = 'verified';
  } catch (e) {
    record.status = 'blocked';
    record.reason = e instanceof Error ? e.message : String(e);
  } finally {
    if (work) {
      try { await rm(work, { recursive: true, force: true }); record.worktreeRemoved = true; }
      catch { record.status = 'blocked'; record.reason = 'Checkout cleanup failed.'; record.worktreeRemoved = false; }
    }
    record.finishedAt = new Date().toISOString();
    await persist(claim, record);
  }
  return { replayed: false, result: record };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.error('Direct execution is disabled: no verified isolation backend is available. Nothing was run.');
  process.exitCode = 2;
}
