import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import type { Repositories } from '@/data/repositories/types';
import { makeBackup, parseBackup } from '@/domain/backup';
import type { BridgeResponse } from '@/domain/bridge';
import { emptyDraft } from '@/domain/tasks';
import type { WorkspaceId } from '@/domain/workspaces';
import { processBridgeRequest } from './bridge';
import { moveTaskBetween } from './workspaceMove';

// In-memory stores and a temp folder only.

const memoryStore = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

function spaces(store = memoryStore()) {
  const byId: Record<WorkspaceId, Repositories> = {
    office: createLocalRepositories(store, 'daybook.dev.v1'),
    personal: createLocalRepositories(store, 'daybook.dev.personal.v1'),
    agents: createLocalRepositories(store, 'daybook.dev.agents.v1'),
  };
  const asked: WorkspaceId[] = [];
  const storageFor = async (w: WorkspaceId) => (asked.push(w), byId[w]);
  return { ...byId, store, asked, storageFor };
}

const req = (type: string, workspace: unknown, params: Record<string, unknown>, id = randomUUID()) => ({
  id,
  body: JSON.stringify({ version: 1, id, workspace, type, params }),
});
const send = (s: ReturnType<typeof spaces>, r: { id: string; body: string }) => processBridgeRequest(r.body, r.id, s.storageFor);
const ok = (r: BridgeResponse) => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.result as Record<string, unknown>;
};
const code = (r: BridgeResponse) => (r.ok ? 'ok' : r.error.code);

async function agentTask(s: ReturnType<typeof spaces>) {
  return ok(await send(s, req('create_task', 'agents', { agent: 'Claude', title: 'Draft the plan', scheduledDate: '2026-12-17' }))).taskId as string;
}

describe('task bridge: comments', () => {
  it('lets agents post and read comments on an Agents task, alongside the user’s', async () => {
    const s = spaces();
    const taskId = await agentTask(s);
    const first = ok(await send(s, req('add_comment', 'agents', { taskId, agent: 'Claude', body: '  First pass done.\nNeeds review.  ' })));
    expect(first).toMatchObject({ taskId, replayed: false });
    await s.agents.comments.add({ taskId, authorKind: 'user', authorName: 'Me', body: 'Looks good' });
    ok(await send(s, req('add_comment', 'agents', { taskId, agent: 'ChatGPT', body: 'Agree, one nit.' })));

    const listed = ok(await send(s, req('list_comments', 'agents', { taskId })));
    expect(listed.taskId).toBe(taskId);
    expect((listed.comments as { author: { kind: string; name: string }; body: string }[]).map((c) => [c.author.kind, c.author.name, c.body])).toEqual([
      ['agent', 'Claude', 'First pass done.\nNeeds review.'],
      ['user', 'Me', 'Looks good'],
      ['agent', 'ChatGPT', 'Agree, one nit.'],
    ]);
  });

  it('can comment on any live task in Agents, also one typed in the app or moved in', async () => {
    const s = spaces();
    const typed = await s.agents.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Typed in Agents' });
    expect(ok(await send(s, req('add_comment', 'agents', { taskId: typed.id, agent: 'Dot', body: 'On it' }))).replayed).toBe(false);
    const office = await s.office.tasks.create({ ...emptyDraft('2026-12-17'), title: 'From Office' });
    await moveTaskBetween(s.office, s.agents, office.id);
    expect(code(await send(s, req('add_comment', 'agents', { taskId: office.id, agent: 'Dot', body: 'Picked up' })))).toBe('ok');
  });

  it('posts a replayed comment once, also after a restart, and rejects the id reused with other content', async () => {
    const s = spaces();
    const taskId = await agentTask(s);
    const r = req('add_comment', 'agents', { taskId, agent: 'Claude', body: 'Status: blocked on API keys' });
    const first = ok(await send(s, r));
    expect(ok(await send(s, r))).toEqual({ taskId, commentId: first.commentId, replayed: true });

    const copy = memoryStore();
    for (const [k, v] of s.store.map) copy.map.set(k, v);
    const restarted = spaces(copy);
    expect(ok(await send(restarted, r))).toEqual({ taskId, commentId: first.commentId, replayed: true });
    expect(await restarted.agents.comments.listForTask(taskId)).toHaveLength(1);

    for (const params of [
      { taskId, agent: 'Claude', body: 'Something else' },
      { taskId, agent: 'ChatGPT', body: 'Status: blocked on API keys' },
    ]) {
      expect(code(await send(s, { id: r.id, body: JSON.stringify({ version: 1, id: r.id, workspace: 'agents', type: 'add_comment', params }) }))).toBe('conflict');
    }
    // The comment's request id cannot be reused for other request types either.
    expect(code(await send(s, { id: r.id, body: JSON.stringify({ version: 1, id: r.id, workspace: 'agents', type: 'get_task_status', params: { taskId } }) }))).toBe('conflict');
    expect(code(await send(s, { id: r.id, body: JSON.stringify({ version: 1, id: r.id, workspace: 'agents', type: 'create_task', params: { agent: 'Claude', title: 'X', scheduledDate: '2026-12-17' } }) }))).toBe('conflict');
    expect(await s.agents.comments.listForTask(taskId)).toHaveLength(1);
  });

  it('works in the Agents space only, checked before any storage is opened', async () => {
    const s = spaces();
    const officeTask = await s.office.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Office' });
    for (const workspace of ['office', 'personal', undefined, 'Agents']) {
      for (const type of ['add_comment', 'list_comments']) {
        const r = req(type, workspace, type === 'add_comment' ? { taskId: officeTask.id, agent: 'Claude', body: 'hi' } : { taskId: officeTask.id });
        expect(code(await send(s, r)), `${type} ${workspace}`).toBe('invalid_request');
      }
    }
    expect(s.asked).toEqual([]);
    expect(await s.office.comments.listForTask(officeTask.id)).toEqual([]);
  });

  it('does not reach tasks outside Agents, deleted tasks, or invalid input', async () => {
    const s = spaces();
    const officeTask = await s.office.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Office' });
    expect(code(await send(s, req('add_comment', 'agents', { taskId: officeTask.id, agent: 'Claude', body: 'hi' })))).toBe('not_found');
    expect(code(await send(s, req('list_comments', 'agents', { taskId: officeTask.id })))).toBe('not_found');
    const taskId = await agentTask(s);
    await s.agents.tasks.remove(taskId);
    expect(code(await send(s, req('add_comment', 'agents', { taskId, agent: 'Claude', body: 'hi' })))).toBe('not_found');

    const live = await agentTask(s);
    const bad: [Record<string, unknown>, string][] = [
      [{ taskId: live, agent: 'Claude' }, '"body"'],
      [{ taskId: live, agent: 'Claude', body: '   ' }, '"body"'],
      [{ taskId: live, agent: 'Claude', body: 'x'.repeat(4001) }, 'at most 4000'],
      [{ taskId: live, body: 'hi' }, '"agent"'],
      [{ taskId: live, agent: 'Bad\nname', body: 'hi' }, '"agent"'],
      [{ taskId: 'nope', agent: 'Claude', body: 'hi' }, '"taskId"'],
      [{ taskId: live, agent: 'Claude', body: 'hi', author: 'user' }, 'Unknown field "author"'],
    ];
    for (const [params, message] of bad) {
      const r = await send(s, req('add_comment', 'agents', params));
      expect(code(r), JSON.stringify(params)).toBe('invalid_request');
      if (!r.ok) expect(r.error.message).toContain(message);
    }
    expect(await s.agents.comments.listForTask(live)).toEqual([]);
  });

  it('keeps comments with a task moved between spaces, and in backups', async () => {
    const s = spaces();
    const taskId = await agentTask(s);
    ok(await send(s, req('add_comment', 'agents', { taskId, agent: 'Claude', body: 'Note for later' })));
    await moveTaskBetween(s.agents, s.office, taskId);
    expect((await s.office.comments.listForTask(taskId)).map((c) => c.body)).toEqual(['Note for later']);
    await moveTaskBetween(s.office, s.agents, taskId);
    expect(await s.agents.comments.listForTask(taskId)).toHaveLength(1);

    const restored = parseBackup(JSON.stringify(makeBackup(await s.agents.backup.exportAll())));
    expect(restored.data.comments?.map((c) => c.body)).toEqual(['Note for later']);
    const fresh = createLocalRepositories(memoryStore(), 'daybook.dev.agents.v1');
    await fresh.backup.replaceAll(restored.data);
    expect((await fresh.comments.listForTask(taskId)).map((c) => c.authorName)).toEqual(['Claude']);
    // Backups made before comments existed still load.
    const old = makeBackup(await s.agents.backup.exportAll());
    delete (old.data as { comments?: unknown }).comments;
    expect(parseBackup(JSON.stringify(old)).data.comments).toEqual([]);
  });
});

describe('task bridge CLI: comment and comments', () => {
  const cli = resolve(__dirname, '../../scripts/daybook-bridge.mjs');
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nudge-bridge-'));
    await mkdir(join(dir, 'requests'));
    await mkdir(join(dir, 'responses'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const run = (args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
      const child = spawn(process.execPath, [cli, ...args, '--dir', dir, '--timeout', '5'], { env: { ...process.env, DAYBOOK_BRIDGE_DIR: '' } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('close', (code) => done({ code, stdout, stderr }));
    });

  it('posts and lists comments, defaulting to the Agents space', async () => {
    const s = spaces();
    const seen: Record<string, unknown>[] = [];
    let stopped = false;
    const loop = (async () => {
      while (!stopped) {
        for (const name of await readdir(join(dir, 'requests'))) {
          if (name.startsWith('.') || !name.endsWith('.json')) continue;
          const fileId = name.slice(0, -5);
          const body = await readFile(join(dir, 'requests', name), 'utf8');
          seen.push(JSON.parse(body));
          const response = await processBridgeRequest(body, fileId, s.storageFor);
          await writeFile(join(dir, 'responses', `.${fileId}.tmp`), JSON.stringify(response));
          await rename(join(dir, 'responses', `.${fileId}.tmp`), join(dir, 'responses', name));
          await rm(join(dir, 'requests', name));
        }
        await new Promise((r) => setTimeout(r, 20));
      }
    })();
    try {
      const created = await run(['create', '--workspace', 'agents', '--agent', 'Claude', '--title', 'CLI task', '--date', '2026-12-17']);
      const taskId = ok(JSON.parse(created.stdout)).taskId as string;

      const posted = await run(['comment', '--task-id', taskId, '--agent', 'Claude', '--body', 'Done with step 1']);
      expect(posted.code, posted.stderr).toBe(0);
      expect(seen.at(-1)).toMatchObject({ workspace: 'agents', type: 'add_comment', params: { taskId, agent: 'Claude', body: 'Done with step 1' } });

      const listed = await run(['comments', '--task-id', taskId]);
      expect(listed.code).toBe(0);
      expect(seen.at(-1)).toMatchObject({ workspace: 'agents', type: 'list_comments' });
      expect((ok(JSON.parse(listed.stdout)).comments as { body: string }[]).map((c) => c.body)).toEqual(['Done with step 1']);

      const elsewhere = await run(['comments', '--workspace', 'office', '--task-id', taskId]);
      expect(elsewhere.code).toBe(1);
      expect(code(JSON.parse(elsewhere.stdout))).toBe('invalid_request');

      const usage = await run(['comment', '--task-id', taskId, '--agent', 'Claude']);
      expect(usage.code).toBe(2);
    } finally {
      stopped = true;
      await loop;
    }
  });
});
