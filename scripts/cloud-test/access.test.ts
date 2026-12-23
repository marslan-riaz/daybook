import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listIdentities, readAccess, setAccess } from '@/data/hosted';
import { createSupabaseRepositories } from '@/data/repositories/supabase';
import { draft, signedOut, signIn } from './helpers';
import { ACCOUNTS, startStack, type Stack } from './stack.mjs';

const TABLES = ['series', 'tasks', 'attachments', 'attachment_files', 'comments', 'runs', 'notes', 'reminder_types', 'reminders', 'leaves', 'settings', 'bridge_requests'];
const SPACES = ['office', 'personal', 'agents'] as const;

let stack: Stack;
let owner: SupabaseClient, one: SupabaseClient, two: SupabaseClient, stranger: SupabaseClient, nobody: SupabaseClient;

/** One row in every table of a space. */
async function seed(space: (typeof SPACES)[number]) {
  const r = createSupabaseRepositories(owner, space);
  const task = await r.tasks.create(draft({ title: `${space} secret` }));
  await r.series.create({ title: 's', description: '', notes: '', startTime: null, estimatedMinutes: 0, priority: 'medium', category: '', kind: 'daily', intervalDays: 1, weekdays: [], startDate: '2026-12-23', endDate: null });
  await r.attachments.add(task.id, 'x.png', 'data:image/png;base64,AAAA');
  await r.comments.add({ taskId: task.id, authorKind: 'user', authorName: 'x', body: 'c' });
  await r.runs.start(task.id, 'dry_run', '2000-01-01T00:00:00Z');
  await r.notes.save('2026-12-23', 'note');
  const type = await r.reminderTypes.create('type');
  await r.reminders.create({ title: 'r', type: type.id, notes: '', nextDueDate: '2026-12-23', dueTime: null, repeatKind: 'none', repeatInterval: 1, untilReplied: false });
  await r.leaves.create({ startDate: '2026-12-24', endDate: '2026-12-24', kind: 'annual', note: '' });
  await r.settings.set('workingDays', '1');
  await r.bridge.claim({ requestId: 'req', kind: 'create_task', payload: '{}', taskId: task.id });
  return task;
}
const tasks: Record<string, string> = {};

beforeAll(async () => {
  stack = await startStack();
  nobody = signedOut(stack);
  [owner, one, two, stranger] = await Promise.all((['owner', 'one', 'two', 'stranger'] as const).map((a) => signIn(stack, a)));
  for (const space of SPACES) tasks[space] = (await seed(space)).id;
  await setAccess(owner, ACCOUNTS.one.id, 'office', true);
  await setAccess(owner, ACCOUNTS.two.id, 'personal', true);
  await setAccess(owner, ACCOUNTS.two.id, 'agents', true);
});
afterAll(() => stack?.stop());

const visible = async (client: SupabaseClient, table: string) => {
  const { data, error } = await client.from(`nudge_${table}`).select('workspace_id');
  if (error) throw new Error(error.code);
  return [...new Set(data.map((r) => r.workspace_id))].sort();
};

describe('who sees what', () => {
  it('reports each account’s own spaces', async () => {
    const spaces = async (c: SupabaseClient) => {
      const a = await readAccess(c);
      return [a.isOwner, ...a.workspaces.map((w) => w.id)];
    };
    expect(await spaces(owner)).toEqual([true, 'office', 'personal', 'agents']);
    expect(await spaces(one)).toEqual([false, 'office']);
    expect(await spaces(two)).toEqual([false, 'personal', 'agents']);
    expect(await spaces(stranger)).toEqual([false]);
  });

  it.each(TABLES)('%s: rows only from granted spaces', async (table) => {
    expect(await visible(owner, table)).toEqual(['agents', 'office', 'personal']);
    expect(await visible(one, table)).toEqual(['office']);
    expect(await visible(two, table)).toEqual(['agents', 'personal']);
    expect(await visible(stranger, table)).toEqual([]);
    await expect(visible(nobody, table)).rejects.toThrow('42501');
  });

  it('refuses every function while signed out', async () => {
    for (const [fn, args] of [
      ['nudge_sync', {}],
      ['nudge_access_list', {}],
      ['nudge_access_set', { p_user: ACCOUNTS.stranger.id, p_workspace: 'office', p_granted: true }],
      ['nudge_search_tasks', { p_workspace: 'office', p_text: 'secret', p_limit: 5 }],
      ['nudge_discard_generated', { p_workspace: 'office', p_id: tasks.office }],
      ['nudge_replace_workspace', { p_workspace: 'office', p_data: {} }],
    ] as const) {
      expect((await nobody.rpc(fn, args)).error?.code, fn).toBe('42501');
    }
  });
});

describe('writes across spaces', () => {
  it('cannot add, change, move or delete rows of another space', async () => {
    const row = { workspace_id: 'personal', id: crypto.randomUUID(), title: 'x', week_start: '2026-12-21' };
    expect((await one.from('nudge_tasks').insert(row)).error?.code).toBe('42501');
    expect((await one.from('nudge_tasks').update({ title: 'hacked' }).eq('id', tasks.personal).select()).data).toEqual([]);
    expect((await one.from('nudge_tasks').upsert({ ...row, id: tasks.personal })).error?.code).toBe('42501');
    expect((await two.from('nudge_tasks').update({ workspace_id: 'agents' }).eq('id', tasks.personal)).error?.code).toBe('42501');
    expect((await one.from('nudge_tasks').delete().eq('id', tasks.office)).error?.code).toBe('42501');
    const { rows } = await stack.db.query('select title from nudge_tasks where workspace_id = $1', ['personal']);
    expect(rows).toEqual([{ title: 'personal secret' }]);
  });

  it('checks the space inside every function', async () => {
    expect((await one.rpc('nudge_search_tasks', { p_workspace: 'personal', p_text: 'secret', p_limit: 5 })).data).toEqual([]);
    expect((await one.rpc('nudge_discard_generated', { p_workspace: 'personal', p_id: tasks.personal })).error?.code).toBe('42501');
    expect((await one.rpc('nudge_replace_workspace', { p_workspace: 'personal', p_data: {} })).error?.code).toBe('42501');
  });

  it('cannot attach to a task of another space through a granted one', async () => {
    const { error } = await one.from('nudge_comments').insert({ workspace_id: 'office', id: crypto.randomUUID(), task_id: tasks.personal, author_kind: 'user', author_name: 'x', body: 'x' });
    expect(error?.code).toBe('23503');
  });

  it('keeps personal preferences to their owner', async () => {
    const mine = { user_id: ACCOUNTS.one.id, key: 'theme', value: 'dark' };
    expect((await one.from('nudge_user_settings').upsert(mine)).error).toBeNull();
    expect((await two.from('nudge_user_settings').select()).data).toEqual([]);
    expect((await two.from('nudge_user_settings').insert({ ...mine, key: 'x' })).error?.code).toBe('42501');
  });
});

describe('worker accounts', () => {
  it('has nothing until granted, then Agents and nothing else', async () => {
    const worker = await signIn(stack, 'worker');
    expect((await readAccess(worker)).workspaces).toEqual([]);
    await setAccess(owner, ACCOUNTS.worker.id, 'agents', true);
    expect((await readAccess(worker)).workspaces.map((w) => w.id)).toEqual(['agents']);

    const agents = createSupabaseRepositories(worker, 'agents').tasks;
    const made = await agents.create(draft({ title: 'By a worker' }));
    expect((await agents.update(made.id, { notes: 'x' })).notes).toBe('x');
    for (const table of TABLES) expect(await visible(worker, table), table).toEqual(['agents']);
    for (const space of ['office', 'personal'] as const) {
      const closed = createSupabaseRepositories(worker, space).tasks;
      expect(await closed.get(tasks[space])).toBeNull();
      await expect(closed.create(draft())).rejects.toThrow('do not have access');
    }
    await expect(setAccess(worker, ACCOUNTS.worker.id, 'office', true)).rejects.toThrow('access');
    await setAccess(owner, ACCOUNTS.worker.id, 'agents', false);
    await expect(agents.create(draft())).rejects.toThrow('do not have access');
  });
});

describe('restoring a backup', () => {
  it('is the owner’s alone, even in a granted space', async () => {
    const count = async () => (await stack.db.query("select count(*)::int n from nudge_tasks where workspace_id = 'agents'")).rows[0].n;
    const had = await count();
    const theirs = createSupabaseRepositories(two, 'agents').backup;
    await expect(theirs.replaceAll(await theirs.exportAll())).rejects.toThrow('do not have access');
    expect(await count()).toBe(had);
    const mine = createSupabaseRepositories(owner, 'agents').backup;
    await mine.replaceAll(await mine.exportAll());
    expect(await count()).toBe(had);
    expect((await stack.db.query("select has_function_privilege('authenticated', 'nudge_private.nudge_replace_workspace(text,jsonb)', 'execute') as can")).rows).toEqual([{ can: false }]);
  });
});

describe('granting and revoking', () => {
  it('is for the owner only', async () => {
    await expect(listIdentities(one)).rejects.toThrow('access');
    await expect(setAccess(one, ACCOUNTS.one.id, 'personal', true)).rejects.toThrow('access');
    expect((await one.schema('nudge_private' as never).from('memberships').select()).error).not.toBeNull();
    expect((await readAccess(one)).workspaces.map((w) => w.id)).toEqual(['office']);
  });

  it('applies at once to a session that is already signed in', async () => {
    const office = createSupabaseRepositories(stranger, 'office');
    const kept = await office.tasks.listByDate('2026-12-23');
    expect(kept).toEqual([]);
    for (const space of SPACES) await setAccess(owner, ACCOUNTS.stranger.id, space, true);
    expect((await readAccess(stranger)).workspaces).toHaveLength(3);
    const [task] = await office.tasks.listByDate('2026-12-23');
    await office.tasks.update(task.id, { notes: 'allowed' });
    await setAccess(owner, ACCOUNTS.stranger.id, 'office', false);
    expect((await readAccess(stranger)).workspaces.map((w) => w.id)).toEqual(['personal', 'agents']);
    await expect(office.tasks.update(task.id, { notes: 'too late' })).rejects.toThrow();
    await expect(office.tasks.create(draft())).rejects.toThrow('do not have access');
    expect((await stack.db.query('select notes from nudge_tasks where id = $1', [task.id])).rows[0].notes).toBe('allowed');
  });

  it('lists identities and never changes the owner', async () => {
    const people = await listIdentities(owner);
    expect(people[0]).toMatchObject({ email: ACCOUNTS.owner.email, isOwner: true, workspaces: ['office', 'personal', 'agents'] });
    expect(people.find((p) => p.userId === ACCOUNTS.two.id)?.workspaces).toEqual(['personal', 'agents']);
    await expect(setAccess(owner, ACCOUNTS.owner.id, 'office', false)).rejects.toThrow('always');
  });
});
