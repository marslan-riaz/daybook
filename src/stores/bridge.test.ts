import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import type { Repositories } from '@/data/repositories/types';
import { makeBackup, parseBackup } from '@/domain/backup';
import { canonicalCreatePayload, isCalendarDate, parseBridgeRequest, type BridgeResponse } from '@/domain/bridge';
import { emptyDraft, taskSourceLabel } from '@/domain/tasks';
import type { WorkspaceId } from '@/domain/workspaces';
import { processBridgeRequest } from './bridge';

// Every test uses an in-memory store or a fresh temp folder, never the app's real data.

const STORAGE_KEYS: Record<WorkspaceId, string> = { office: 'daybook.dev.v1', personal: 'daybook.dev.personal.v1', agents: 'daybook.dev.agents.v1' };

const memoryStore = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

/** Both workspaces over one store, plus a storage resolver that records which workspaces were asked for. */
function workspaces(store = memoryStore()) {
  const office = createLocalRepositories(store, STORAGE_KEYS.office);
  const personal = createLocalRepositories(store, STORAGE_KEYS.personal);
  const agents = createLocalRepositories(store, STORAGE_KEYS.agents);
  const byId: Record<WorkspaceId, Repositories> = { office, personal, agents };
  const asked: WorkspaceId[] = [];
  const storageFor = vi.fn(async (w: WorkspaceId) => {
    asked.push(w);
    return byId[w];
  });
  return { store, office, personal, agents, asked, storageFor };
}

const createBody = (id: string, workspace: unknown, params: Record<string, unknown>) =>
  JSON.stringify({ version: 1, id, workspace, type: 'create_task', params });
const statusBody = (id: string, workspace: unknown, taskId: string) =>
  JSON.stringify({ version: 1, id, workspace, type: 'get_task_status', params: { taskId } });

const VALID = {
  agent: 'Claude',
  title: 'Prepare the client demo',
  scheduledDate: '2026-12-17',
  description: 'Slides and a dry run',
  startTime: '09:30',
  estimatedMinutes: 90,
};

type Resolver = (w: WorkspaceId) => Promise<Repositories>;

async function create(storageFor: Resolver, workspace: WorkspaceId, params: Record<string, unknown> = VALID, id = randomUUID()) {
  return { id, response: await processBridgeRequest(createBody(id, workspace, params), id, storageFor) };
}

async function status(storageFor: Resolver, workspace: WorkspaceId, taskId: string) {
  const id = randomUUID();
  return processBridgeRequest(statusBody(id, workspace, taskId), id, storageFor);
}

function okResult(response: BridgeResponse) {
  if (!response.ok) throw new Error(`Expected ok, got ${response.error.code}: ${response.error.message}`);
  return response.result as Record<string, unknown>;
}

const errorCode = (response: BridgeResponse) => (response.ok ? 'ok' : response.error.code);
const allTasks = async (repos: Repositories) => (await repos.backup.exportAll()).tasks;

describe('task bridge: workspace', () => {
  it('creates in Personal when Personal is named, marked as made by the agent, and leaves Office alone', async () => {
    const ws = workspaces();
    const { response } = await create(ws.storageFor, 'personal');
    const { taskId, replayed } = okResult(response);
    expect(replayed).toBe(false);
    expect(ws.asked).toEqual(['personal']);
    expect(await ws.personal.tasks.get(taskId as string)).toMatchObject({
      title: 'Prepare the client demo',
      description: 'Slides and a dry run',
      taskDate: '2026-12-17',
      weekStart: '2026-12-14',
      startTime: '09:30',
      estimatedMinutes: 90,
      priority: 'medium',
      status: 'pending',
      source: 'agent',
      agentName: 'Claude',
    });
    expect(await allTasks(ws.office)).toHaveLength(0);
  });

  it('creates in Office when Office is named, and leaves Personal alone', async () => {
    const ws = workspaces();
    const { response } = await create(ws.storageFor, 'office', { ...VALID, agent: 'ChatGPT' });
    const task = await ws.office.tasks.get(okResult(response).taskId as string);
    expect(task).toMatchObject({ source: 'agent', agentName: 'ChatGPT' });
    expect(ws.asked).toEqual(['office']);
    expect(await allTasks(ws.personal)).toHaveLength(0);
  });

  it('creates in Agents when Agents is named, and leaves the other spaces alone', async () => {
    const ws = workspaces();
    const { response } = await create(ws.storageFor, 'agents', { ...VALID, agent: 'Dot' });
    const taskId = okResult(response).taskId as string;
    expect(await ws.agents.tasks.get(taskId)).toMatchObject({ source: 'agent', agentName: 'Dot' });
    expect(ws.asked).toEqual(['agents']);
    expect(await allTasks(ws.office)).toHaveLength(0);
    expect(await allTasks(ws.personal)).toHaveLength(0);
    expect(okResult(await status(ws.storageFor, 'agents', taskId)).status).toBe('pending');
    expect(errorCode(await status(ws.storageFor, 'personal', taskId))).toBe('not_found');
  });

  it('rejects a missing or invalid workspace before touching any storage', async () => {
    const ws = workspaces();
    const id = randomUUID();
    const cases: [string, string][] = [
      [JSON.stringify({ version: 1, id, type: 'create_task', params: VALID }), '"workspace" is required'],
      [createBody(id, 'home', VALID), '"workspace" must be'],
      [createBody(id, 'Office', VALID), '"workspace" must be'],
      [createBody(id, null, VALID), '"workspace" must be'],
      [createBody(id, ['office'], VALID), '"workspace" must be'],
      [JSON.stringify({ version: 1, id, type: 'get_task_status', params: { taskId: randomUUID() } }), '"workspace" is required'],
      [statusBody(id, '', randomUUID()), '"workspace" must be'],
    ];
    for (const [body, message] of cases) {
      const response = await processBridgeRequest(body, id, ws.storageFor);
      expect(errorCode(response), body).toBe('invalid_request');
      if (!response.ok) expect(response.error.message, body).toContain(message);
    }
    expect(ws.storageFor).not.toHaveBeenCalled();
  });

  it('never moves, changes or deletes tasks that were already there', async () => {
    const ws = workspaces();
    await ws.office.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Existing office task' });
    await ws.personal.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Existing personal task' });
    const before = { office: await allTasks(ws.office), personal: await allTasks(ws.personal) };
    await create(ws.storageFor, 'personal');
    await create(ws.storageFor, 'office');
    const after = { office: await allTasks(ws.office), personal: await allTasks(ws.personal) };
    expect(after.office.slice(0, 1)).toEqual(before.office);
    expect(after.personal.slice(0, 1)).toEqual(before.personal);
    expect(after.office).toHaveLength(2);
    expect(after.personal).toHaveLength(2);
  });
});

describe('task bridge: create_task', () => {
  it('defaults to no start time and no estimate when they are left out', async () => {
    const ws = workspaces();
    const { response } = await create(ws.storageFor, 'personal', { agent: 'Claude', title: 'Call back', scheduledDate: '2026-12-18' });
    expect(await ws.personal.tasks.get(okResult(response).taskId as string)).toMatchObject({ description: '', startTime: null, estimatedMinutes: 0 });
  });

  it('returns the same task for a replayed request, in each workspace and after a restart, without a second row', async () => {
    const ws = workspaces();
    for (const workspace of ['personal', 'office'] as const) {
      const first = await create(ws.storageFor, workspace);
      const taskId = okResult(first.response).taskId;
      const again = await processBridgeRequest(createBody(first.id, workspace, VALID), first.id, ws.storageFor);
      expect(okResult(again)).toEqual({ taskId, replayed: true });

      // "Restart": nothing in memory survives, only the stored data (copied into a new store).
      const copy = memoryStore();
      for (const [k, v] of ws.store.map) copy.map.set(k, v);
      const restarted = workspaces(copy);
      const afterRestart = await processBridgeRequest(createBody(first.id, workspace, VALID), first.id, restarted.storageFor);
      expect(okResult(afterRestart)).toEqual({ taskId, replayed: true });
      // Whitespace is normalized, so this is the same request.
      const spaced = await processBridgeRequest(
        createBody(first.id, workspace, { ...VALID, title: '  Prepare the client demo ', agent: ' Claude ' }),
        first.id,
        restarted.storageFor,
      );
      expect(okResult(spaced).taskId).toBe(taskId);
      expect(await allTasks(restarted[workspace])).toHaveLength(1);
    }
  });

  it('finishes a create that stopped after recording the request, still without a second row', async () => {
    const ws = workspaces();
    const id = randomUUID();
    const request = parseBridgeRequest(createBody(id, 'personal', VALID), id);
    if (request.type !== 'create_task') throw new Error('unexpected');
    const taskId = randomUUID();
    // Step 1 happened, then the app quit before step 2.
    await ws.personal.bridge.claim({ requestId: id, kind: 'create_task', payload: canonicalCreatePayload(request.params), taskId });
    const replay = await processBridgeRequest(createBody(id, 'personal', VALID), id, ws.storageFor);
    expect(okResult(replay)).toEqual({ taskId, replayed: false });
    expect(await allTasks(ws.personal)).toHaveLength(1);
    expect((await ws.personal.tasks.get(taskId))?.agentName).toBe('Claude');
  });

  it('rejects a request id reused with a different payload', async () => {
    const ws = workspaces();
    const { id, response } = await create(ws.storageFor, 'personal');
    const taskId = okResult(response).taskId as string;
    for (const changed of [
      { ...VALID, title: 'Something else' },
      { ...VALID, scheduledDate: '2026-12-18' },
      { ...VALID, estimatedMinutes: 30 },
      { ...VALID, agent: 'ChatGPT' },
    ]) {
      expect(errorCode(await processBridgeRequest(createBody(id, 'personal', changed), id, ws.storageFor))).toBe('conflict');
    }
    // A status request may not reuse a create request's id either.
    expect(errorCode(await processBridgeRequest(statusBody(id, 'personal', taskId), id, ws.storageFor))).toBe('conflict');
    expect(await allTasks(ws.personal)).toHaveLength(1);
  });

  it('checks a request id only within the named workspace (no look into the other one)', async () => {
    const ws = workspaces();
    const first = await create(ws.storageFor, 'office');
    ws.asked.length = 0;
    const other = await processBridgeRequest(createBody(first.id, 'personal', VALID), first.id, ws.storageFor);
    expect(ws.asked).toEqual(['personal']);
    expect(okResult(other).taskId).not.toBe(okResult(first.response).taskId);
  });

  it('rejects malformed and invalid requests without creating anything', async () => {
    const ws = workspaces();
    const id = randomUUID();
    const cases: [string, string, string][] = [
      ['{"version": 1, "id":', 'malformed_json', 'not valid JSON'],
      ['[]', 'invalid_request', 'JSON object'],
      [JSON.stringify({ version: 2, id, workspace: 'personal', type: 'create_task', params: VALID }), 'invalid_request', '"version"'],
      [createBody(randomUUID(), 'personal', VALID), 'invalid_request', 'file name'],
      [JSON.stringify({ version: 1, id, workspace: 'personal', type: 'complete_task', params: {} }), 'invalid_request', '"type"'],
      [JSON.stringify({ version: 1, id, workspace: 'personal', type: 'create_task', params: VALID, extra: 1 }), 'invalid_request', 'Unknown field "extra"'],
      [createBody(id, 'personal', { ...VALID, agent: undefined }), 'invalid_request', '"agent" is required'],
      [createBody(id, 'personal', { ...VALID, agent: '  ' }), 'invalid_request', '"agent" is required'],
      [createBody(id, 'personal', { ...VALID, agent: 'x'.repeat(61) }), 'invalid_request', '"agent" must be'],
      [createBody(id, 'personal', { ...VALID, agent: 'Claude\n<script>' }), 'invalid_request', '"agent" must be'],
      [createBody(id, 'personal', { ...VALID, title: undefined }), 'invalid_request', '"title"'],
      [createBody(id, 'personal', { ...VALID, title: '   ' }), 'invalid_request', 'title'],
      [createBody(id, 'personal', { ...VALID, title: 'x'.repeat(201) }), 'invalid_request', 'title'],
      [createBody(id, 'personal', { ...VALID, scheduledDate: undefined }), 'invalid_request', '"scheduledDate"'],
      [createBody(id, 'personal', { ...VALID, scheduledDate: '2026-02-31' }), 'invalid_request', '"scheduledDate"'],
      [createBody(id, 'personal', { ...VALID, startTime: '25:00' }), 'invalid_request', '"startTime"'],
      [createBody(id, 'personal', { ...VALID, estimatedMinutes: 1.5 }), 'invalid_request', '"estimatedMinutes"'],
      [createBody(id, 'personal', { ...VALID, estimatedMinutes: -5 }), 'invalid_request', 'zero or more'],
      [createBody(id, 'personal', { ...VALID, estimatedMinutes: 99_999 }), 'invalid_request', 'too large'],
      [createBody(id, 'personal', { ...VALID, dueDate: '2026-12-20' }), 'invalid_request', 'scheduledDate'],
      [createBody(id, 'personal', { ...VALID, source: 'manual' }), 'invalid_request', 'Unknown field "source"'],
      [statusBody(id, 'personal', 'not-a-task-id'), 'invalid_request', '"taskId"'],
    ];
    for (const [body, code, message] of cases) {
      const response = await processBridgeRequest(body, id, ws.storageFor);
      expect(errorCode(response), body).toBe(code);
      if (!response.ok) expect(response.error.message, body).toContain(message);
    }
    expect(await allTasks(ws.personal)).toHaveLength(0);
    expect(await allTasks(ws.office)).toHaveLength(0);
  });

  it('checks real calendar dates', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2026-02-29')).toBe(false);
  });
});

describe('task bridge: get_task_status', () => {
  it('reports pending, completed with completedAt after it is marked done, pending again, then not_found once deleted', async () => {
    const ws = workspaces();
    const taskId = okResult((await create(ws.storageFor, 'personal')).response).taskId as string;
    expect(okResult(await status(ws.storageFor, 'personal', taskId))).toEqual({ taskId, status: 'pending', completedAt: null });
    // Marked done in the app: the same patch taskStore.toggleComplete writes.
    const completedAt = '2026-12-17T10:15:00.000Z';
    await ws.personal.tasks.update(taskId, { status: 'completed', completedAt });
    expect(okResult(await status(ws.storageFor, 'personal', taskId))).toEqual({ taskId, status: 'completed', completedAt });
    await ws.personal.tasks.update(taskId, { status: 'pending', completedAt: null });
    expect(okResult(await status(ws.storageFor, 'personal', taskId))).toEqual({ taskId, status: 'pending', completedAt: null });
    await ws.personal.tasks.remove(taskId);
    expect(errorCode(await status(ws.storageFor, 'personal', taskId))).toBe('not_found');
  });

  it('answers only within the named workspace, with no fallback to the other one', async () => {
    const ws = workspaces();
    const personalTask = okResult((await create(ws.storageFor, 'personal')).response).taskId as string;
    const officeTask = okResult((await create(ws.storageFor, 'office')).response).taskId as string;
    ws.asked.length = 0;
    expect(errorCode(await status(ws.storageFor, 'office', personalTask))).toBe('not_found');
    expect(errorCode(await status(ws.storageFor, 'personal', officeTask))).toBe('not_found');
    expect(ws.asked).toEqual(['office', 'personal']);
    expect(okResult(await status(ws.storageFor, 'personal', personalTask)).status).toBe('pending');
    expect(okResult(await status(ws.storageFor, 'office', officeTask)).status).toBe('pending');
  });

  it('never reveals tasks the bridge did not create', async () => {
    const ws = workspaces();
    for (const workspace of ['personal', 'office'] as const) {
      const typed = await ws[workspace].tasks.create({ ...emptyDraft('2026-12-17'), title: `Typed in ${workspace}` });
      const response = await status(ws.storageFor, workspace, typed.id);
      expect(errorCode(response)).toBe('not_found');
      expect(JSON.stringify(response)).not.toContain('Typed in');
    }
  });
});

describe('task source', () => {
  it('marks tasks made in the app as manual, and keeps the source through a backup', async () => {
    const ws = workspaces();
    const manual = await ws.personal.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Typed' });
    expect(manual).toMatchObject({ source: 'manual', agentName: null });
    expect(taskSourceLabel(manual)).toBe('Manual');
    const agentTaskId = okResult((await create(ws.storageFor, 'personal')).response).taskId as string;
    const agentTask = (await ws.personal.tasks.get(agentTaskId))!;
    expect(taskSourceLabel(agentTask)).toBe('Agent: Claude');

    const restored = parseBackup(JSON.stringify(makeBackup(await ws.personal.backup.exportAll())));
    const byId = new Map(restored.data.tasks.map((t) => [t.id, t]));
    expect(byId.get(manual.id)).toMatchObject({ source: 'manual', agentName: null });
    expect(byId.get(agentTaskId)).toMatchObject({ source: 'agent', agentName: 'Claude' });
  });

  it('treats tasks stored before sources existed as manual', async () => {
    const store = memoryStore();
    const old = { ...emptyDraft('2026-12-17'), id: randomUUID(), title: 'Old', status: 'pending', completedAt: null, sortOrder: 0, timerStartedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
    store.setItem(STORAGE_KEYS.office, JSON.stringify({ tasks: [old] }));
    expect(await createLocalRepositories(store, STORAGE_KEYS.office).tasks.get(old.id)).toMatchObject({ source: 'manual', agentName: null });
  });
});

describe('task bridge: the app answers for the named workspace whichever one is open', () => {
  const storage = memoryStore();

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('window', { localStorage: storage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('creates in Office while Personal is open and in Personal while Office is open; the app can complete them', async () => {
    const data = await import('@/data');
    const { answerBridgeRequest } = await import('./bridge');
    const { useTaskStore } = await import('./taskStore');
    const office = await data.getRepositoriesFor('office');
    const personal = await data.getRepositoriesFor('personal');

    data.setActiveWorkspace('personal');
    const id1 = randomUUID();
    const officeTask = okResult(await answerBridgeRequest(id1, createBody(id1, 'office', VALID))).taskId as string;
    expect(await office.tasks.get(officeTask)).not.toBeNull();
    expect(await personal.tasks.get(officeTask)).toBeNull();

    data.setActiveWorkspace('office');
    const id2 = randomUUID();
    const personalTask = okResult(await answerBridgeRequest(id2, createBody(id2, 'personal', VALID))).taskId as string;
    expect(await personal.tasks.get(personalTask)).not.toBeNull();
    expect(await office.tasks.get(personalTask)).toBeNull();

    // Mark the Office task done the way the Daily Tasks checkbox does (Office is open).
    await useTaskStore.getState().toggleComplete((await office.tasks.get(officeTask))!);
    data.setActiveWorkspace('personal');
    const id3 = randomUUID();
    const result = okResult(await answerBridgeRequest(id3, statusBody(id3, 'office', officeTask)));
    expect(result.status).toBe('completed');
    expect(typeof result.completedAt).toBe('string');
  });
});

describe('task bridge CLI', () => {
  const cli = resolve(__dirname, '../../scripts/daybook-bridge.mjs');
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'daybook-bridge-'));
    await mkdir(join(dir, 'requests'));
    await mkdir(join(dir, 'responses'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const run = (args: string[], timeout = '5') =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
      const child = spawn(process.execPath, [cli, ...args, '--dir', dir, '--timeout', timeout], { env: { ...process.env, DAYBOOK_BRIDGE_DIR: '' } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('close', (code) => done({ code, stdout, stderr }));
    });

  /** Stands in for the app: answers each complete request file the way the Rust inbox and the store do. */
  function fakeApp(storageFor: Resolver) {
    let stopped = false;
    const seen: Record<string, unknown>[] = [];
    const loop = (async () => {
      while (!stopped) {
        for (const name of await readdir(join(dir, 'requests'))) {
          if (name.startsWith('.') || !name.endsWith('.json')) continue;
          const fileId = name.slice(0, -5);
          const body = await readFile(join(dir, 'requests', name), 'utf8');
          seen.push(JSON.parse(body));
          const response = await processBridgeRequest(body, fileId, storageFor);
          await writeFile(join(dir, 'responses', `.${fileId}.tmp`), JSON.stringify(response));
          await rename(join(dir, 'responses', `.${fileId}.tmp`), join(dir, 'responses', name));
          await rm(join(dir, 'requests', name));
        }
        await new Promise((r) => setTimeout(r, 20));
      }
    })();
    return { seen, stop: async () => ((stopped = true), await loop) };
  }

  it('creates in Personal by default and in Office when asked, retries safely, and keeps status per workspace', async () => {
    const ws = workspaces();
    const app = fakeApp(ws.storageFor);
    try {
      const requestId = randomUUID();
      const personalArgs = ['create', '--agent', 'Claude', '--title', 'Personal bridge task', '--date', '2026-12-17', '--request-id', requestId];
      const first = await run(personalArgs);
      expect(first.code, first.stderr).toBe(0);
      const personalTask = okResult(JSON.parse(first.stdout)).taskId as string;
      expect(app.seen[0]).toEqual({
        version: 1,
        id: requestId,
        workspace: 'personal',
        type: 'create_task',
        params: { agent: 'Claude', title: 'Personal bridge task', scheduledDate: '2026-12-17' },
      });
      expect(await ws.personal.tasks.get(personalTask)).toMatchObject({ source: 'agent', agentName: 'Claude' });

      const retry = await run(personalArgs);
      expect(okResult(JSON.parse(retry.stdout))).toEqual({ taskId: personalTask, replayed: true });
      expect(await allTasks(ws.personal)).toHaveLength(1);

      const office = await run(['create', '--workspace', 'office', '--agent', 'ChatGPT', '--title', 'Office bridge task', '--date', '2026-12-17', '--start', '09:30', '--estimate-minutes', '45']);
      expect(office.code, office.stderr).toBe(0);
      const officeTask = okResult(JSON.parse(office.stdout)).taskId as string;
      expect(app.seen.at(-1)).toMatchObject({ workspace: 'office', params: { agent: 'ChatGPT', startTime: '09:30', estimatedMinutes: 45 } });
      expect(await ws.office.tasks.get(officeTask)).toMatchObject({ title: 'Office bridge task', agentName: 'ChatGPT' });
      expect(await allTasks(ws.office)).toHaveLength(1);
      expect(await allTasks(ws.personal)).toHaveLength(1);

      const agentsRun = await run(['create', '--workspace', 'agents', '--agent', 'Dot', '--title', 'Agents bridge task', '--date', '2026-12-17']);
      expect(agentsRun.code, agentsRun.stderr).toBe(0);
      expect(app.seen.at(-1)).toMatchObject({ workspace: 'agents' });
      const agentsTask = okResult(JSON.parse(agentsRun.stdout)).taskId as string;
      expect(await ws.agents.tasks.get(agentsTask)).toMatchObject({ agentName: 'Dot' });
      const agentsStatus = await run(['status', '--workspace', 'agents', '--task-id', agentsTask]);
      expect(okResult(JSON.parse(agentsStatus.stdout)).status).toBe('pending');

      // status defaults to Personal too, and always sends the workspace.
      const personalStatus = await run(['status', '--task-id', personalTask]);
      expect(okResult(JSON.parse(personalStatus.stdout))).toEqual({ taskId: personalTask, status: 'pending', completedAt: null });
      expect(app.seen.at(-1)).toMatchObject({ workspace: 'personal', type: 'get_task_status' });
      const officeStatus = await run(['status', '--workspace', 'office', '--task-id', officeTask]);
      expect(okResult(JSON.parse(officeStatus.stdout)).status).toBe('pending');
      const wrongPlace = await run(['status', '--task-id', officeTask]);
      expect(wrongPlace.code).toBe(1);
      expect(errorCode(JSON.parse(wrongPlace.stdout))).toBe('not_found');

      // Responses are collected and removed; nothing is left in the inbox.
      expect(await readdir(join(dir, 'responses'))).toEqual([]);
      expect(await readdir(join(dir, 'requests'))).toEqual([]);
    } finally {
      await app.stop();
    }
  });

  it('rejects bad arguments before sending anything, and times out cleanly when the app is not running', async () => {
    for (const args of [
      ['create', '--title', 'No agent', '--date', '2026-12-17'],
      ['create', '--agent', 'Claude', '--title', 'No date'],
      ['create', '--agent', 'Claude', '--title', 'T', '--date', '2026-12-17', '--workspace', 'home'],
      ['create', '--agent', 'Claude', '--title', 'T', '--date', '2026-12-17', '--workspace', 'Agents'],
      ['status', '--task-id', randomUUID(), '--workspace', 'Office'],
    ]) {
      const result = await run(args);
      expect(result.code, args.join(' ')).toBe(2);
    }
    expect(await readdir(join(dir, 'requests'))).toEqual([]);

    const res = await run(['status', '--task-id', randomUUID()], '0.3');
    expect(res.code).toBe(3);
    expect(res.stderr).toContain('--request-id');
    expect((await readdir(join(dir, 'requests'))).filter((n) => !n.startsWith('.'))).toHaveLength(1);
  });
});
