/**
 * One-shot authenticated runner adapter. Supply a separate, scoped signed-in Supabase client.
 * No credentials are read from Nudge tickets. This pilot is not enabled against production.
 *
 * State under runRoot, one file per request:
 *   claims/      claimed, no result yet. Never enough to run: the server is asked again each time.
 *   outbox/      ran, result not confirmed by the server. Only ever sent, never run again.
 *   delivered/   confirmed.
 *   quarantine/  refused, expired or unreadable. Needs the owner; never run, sent or retried.
 * Each call tries every waiting receipt once and starts at most one job, so one bad entry cannot
 * hold up the others.
 */
import path from 'node:path';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { requireBackend, type IsolationBackend } from './isolation.mts';
import { localRun, requestDigest, roots, RunUnfinished, validRequest, verify, type Config, type Permission, type Request, type Result } from './runner.mts';

export interface RpcClient { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: null | { message: string; code?: string } }> }
export interface WorkerOptions { isolation: IsolationBackend }
export interface Outcome { status: string; claimed?: boolean; replayed?: boolean; requestId?: string; testedRevision?: string | null; reason?: string }
interface Claim { leaseToken: string; leaseUntil: string; request: Request }
interface Receipt { requestId: string; leaseToken: string; status: 'verified' | 'failed' | 'blocked'; evidence: Record<string, unknown>; testedRevision: string | null }
type Attempt = { outcome: Outcome; ran: boolean };
type Folder = 'claims' | 'outbox' | 'delivered' | 'quarantine';
interface Context { client: RpcClient; config: Config; isolation: IsolationBackend; file(folder: Folder, id: string): string }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && uuid.test(v);
/** The server's word that a receipt will never be accepted (see the migration). */
const REFUSED = 'NR001';

class RpcFailure extends Error {
  code: string;
  constructor(message: string, code: string) { super(message); this.code = code; }
}
async function rpc(client: RpcClient, name: string, args: Record<string, unknown>): Promise<any> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new RpcFailure(error.message, error.code ?? '');
  return data;
}

async function readJson(file: string): Promise<any> {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (e: any) { if (e.code === 'ENOENT') return undefined; throw e; }
}
async function writeJson(file: string, value: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
  await rename(tmp, file);
}
const remove = (file: string) => unlink(file).catch((e: any) => { if (e.code !== 'ENOENT') throw e; });

/** The isolation gate comes first: without it nothing is claimed, so no approval is used up. */
async function open(client: RpcClient, config: Config, options: WorkerOptions): Promise<Context> {
  const { runRoot, workRoot } = await roots(config);
  const isolation = await requireBackend(options?.isolation, [runRoot, workRoot]);
  for (const folder of ['claims', 'outbox', 'delivered', 'quarantine']) await mkdir(path.join(runRoot, folder), { recursive: true, mode: 0o700 });
  return { client, config, isolation, file: (folder, id) => path.join(runRoot, folder, `${id}.json`) };
}
async function waiting(ctx: Context, folder: Folder): Promise<string[]> {
  const names = await readdir(path.dirname(ctx.file(folder, 'x')));
  return names.filter((n) => n.endsWith('.json') && uuid.test(n.slice(0, -5))).map((n) => n.slice(0, -5)).sort();
}

async function quarantine(ctx: Context, requestId: string, reason: string): Promise<Outcome> {
  // Without the lease token, so the entry cannot be put back to work.
  await writeJson(ctx.file('quarantine', requestId), { requestId, reason, quarantinedAt: new Date().toISOString() });
  await remove(ctx.file('claims', requestId));
  await remove(ctx.file('outbox', requestId));
  return { status: 'blocked', claimed: false, requestId, reason };
}

function evidenceFor(r: Result) {
  return {
    testedRevision: r.testedRevision ?? null,
    profile: r.request.profile,
    steps: r.steps.map((s, i) => ({
      step: i + 1, program: path.basename(s.command[0]).replace(/[^A-Za-z0-9._+-]/g, '_').slice(0, 80),
      exitCode: s.exitCode, timedOut: s.timedOut, durationMs: s.durationMs,
    })),
    worktreeRemoved: r.worktreeRemoved ?? null,
    // Never send raw stdout/stderr, filesystem paths, tokens or arbitrary external instructions.
    reason: r.status === 'verified' ? null
      : r.status === 'failed' ? 'registered test failed'
      : r.steps.some((s) => s.timedOut) ? 'registered test timed out' : 'verification blocked; review local receipt',
  };
}

function parseClaim(value: any, requestId: string): Claim | null {
  if (!value || !isUuid(value.leaseToken) || typeof value.leaseUntil !== 'string' || Number.isNaN(Date.parse(value.leaseUntil))) return null;
  if (!validRequest(value.request) || value.request.requestId !== requestId) return null;
  return { leaseToken: value.leaseToken, leaseUntil: value.leaseUntil, request: value.request };
}

/** Sends one waiting receipt once. */
async function deliver(ctx: Context, requestId: string): Promise<Outcome> {
  let receipt: Receipt | undefined;
  try { receipt = await readJson(ctx.file('outbox', requestId)); } catch { /* Unreadable: handled below. */ }
  if (!receipt || receipt.requestId !== requestId || !isUuid(receipt.leaseToken) || !['verified', 'failed', 'blocked'].includes(receipt.status))
    return quarantine(ctx, requestId, 'Unreadable local receipt.');
  let reply: any;
  try {
    reply = await rpc(ctx.client, 'nudge_runner_finish', { p_request: requestId, p_lease: receipt.leaseToken, p_status: receipt.status, p_evidence: receipt.evidence });
    if (typeof reply?.status !== 'string') throw new Error('Malformed reply.');
  } catch (e) {
    if (e instanceof RpcFailure && e.code === REFUSED) return quarantine(ctx, requestId, `Server refused the receipt: ${e.message}`);
    return { status: 'undelivered', claimed: true, requestId, reason: 'The result is kept and will be sent again. The checks will not be repeated.' };
  }
  const delivered: Outcome = { status: reply.status, replayed: reply.replayed === true, requestId, testedRevision: receipt.testedRevision };
  await writeJson(ctx.file('delivered', requestId), delivered);
  await remove(ctx.file('outbox', requestId));
  await remove(ctx.file('claims', requestId));
  return delivered;
}

async function settle(ctx: Context, claim: Claim, result: Result): Promise<Outcome> {
  const { requestId } = claim.request;
  if (result.denied) return quarantine(ctx, requestId, `Permission to run was refused: ${result.denied}.`);
  if (result.status === 'running') return { status: 'running', claimed: false, requestId };
  const receipt: Receipt = { requestId, leaseToken: claim.leaseToken, status: result.status, evidence: evidenceFor(result), testedRevision: result.testedRevision ?? null };
  await writeJson(ctx.file('outbox', requestId), receipt);
  await remove(ctx.file('claims', requestId));
  return deliver(ctx, requestId);
}

async function execute(ctx: Context, claim: Claim): Promise<Attempt> {
  const { requestId } = claim.request;
  // An authorized execution consumes the invocation budget even if delivery is later refused.
  let authorized = false;
  const authorize = async (neededSeconds: number): Promise<Permission> => {
    const reply = await rpc(ctx.client, 'nudge_runner_begin', { p_request: requestId, p_lease: claim.leaseToken, p_needed_seconds: neededSeconds });
    if (reply?.permitted !== true) return { permitted: false, reason: typeof reply?.reason === 'string' ? reply.reason : 'refused' };
    if (!validRequest(reply.request) || requestDigest(reply.request) !== requestDigest(claim.request)) return { permitted: false, reason: 'request_mismatch' };
    authorized = true;
    return { permitted: true };
  };
  try {
    const { result } = await verify(ctx.config, claim.request, { isolation: ctx.isolation, authorize });
    const outcome = await settle(ctx, claim, result);
    return { outcome, ran: authorized || outcome.claimed !== false };
  } catch (e) {
    // Another process on this machine got there first; it owns the result.
    if (e instanceof RunUnfinished) return { outcome: { status: 'running', claimed: false, requestId }, ran: false };
    throw e;
  }
}

/** Continues a claim left by an earlier call. `ran` says whether this used the call's one job. */
async function recover(ctx: Context, requestId: string): Promise<Attempt> {
  let claim: Claim | null = null;
  let prior: Result | 'none' | 'unfinished' = 'none';
  try {
    claim = parseClaim(await readJson(ctx.file('claims', requestId)), requestId);
    if (claim) prior = await localRun(ctx.config, claim.request);
  } catch { claim = null; }
  if (!claim) return { outcome: await quarantine(ctx, requestId, 'Unreadable or mismatched local claim.'), ran: false };
  if (typeof prior !== 'string') return { outcome: await settle(ctx, claim, prior), ran: false };
  if (Date.parse(claim.leaseUntil) <= Date.now()) return { outcome: await quarantine(ctx, requestId, 'Lease expired; owner review required.'), ran: false };
  // Interrupted, or running in another process right now. Left alone until the lease ends.
  if (prior === 'unfinished') return { outcome: { status: 'running', claimed: false, requestId, reason: 'Started earlier without a result; it will not be repeated.' }, ran: false };
  return execute(ctx, claim);
}

async function claimAndRun(ctx: Context, requestId: string): Promise<Attempt> {
  const data = await rpc(ctx.client, 'nudge_runner_claim', { p_request: requestId });
  if (data?.claimed !== true) return { outcome: { status: String(data?.status ?? 'blocked'), claimed: false, requestId }, ran: false };
  const claim = parseClaim(data, requestId);
  if (!claim) throw new Error('Malformed server approval.');
  await writeJson(ctx.file('claims', requestId), claim);
  return execute(ctx, claim);
}

export async function runApprovedOnce(client: RpcClient, requestId: string, config: Config, options: WorkerOptions): Promise<Outcome> {
  if (!isUuid(requestId)) throw new Error('Invalid approved request ID.');
  const ctx = await open(client, config, options);
  const delivered = await readJson(ctx.file('delivered', requestId));
  if (delivered) return { ...delivered, replayed: true };
  const held = await readJson(ctx.file('quarantine', requestId));
  if (held) return { status: 'blocked', claimed: false, requestId, reason: held.reason };
  if ((await waiting(ctx, 'outbox')).includes(requestId)) return deliver(ctx, requestId);
  if ((await waiting(ctx, 'claims')).includes(requestId)) return (await recover(ctx, requestId)).outcome;
  return (await claimAndRun(ctx, requestId)).outcome;
}

export async function runNextApproved(client: RpcClient, config: Config, options: WorkerOptions): Promise<Outcome> {
  const ctx = await open(client, config, options);
  let last: Outcome | undefined;
  for (const id of await waiting(ctx, 'outbox')) last = await deliver(ctx, id);
  const undelivered = new Set(await waiting(ctx, 'outbox'));
  for (const id of await waiting(ctx, 'claims')) {
    if (undelivered.has(id)) continue;
    const { outcome, ran } = await recover(ctx, id);
    if (ran) return outcome;
    last = outcome;
  }
  // A request that turns out stale is passed over, a bounded number of times and never twice.
  const seen = new Set<string>();
  while (seen.size < 10) {
    const id = await rpc(client, 'nudge_runner_next', {});
    if (!id) break;
    if (!isUuid(id)) throw new Error('Malformed server reply.');
    if (seen.has(id)) break;
    seen.add(id);
    const { outcome, ran } = await claimAndRun(ctx, id);
    last = outcome;
    if (ran) return outcome;
  }
  return last ?? { status: 'waiting', claimed: false };
}
