import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listIdentities, readAccess } from '@/data/hosted';
import { createSupabaseRepositories } from '@/data/repositories/supabase';
import { signedOut, signIn } from './helpers';
import { ACCOUNTS, startStack, type Stack } from './stack.mjs';

/**
 * The release rehearsed end to end on a throwaway database, in the order of docs/RELEASE.md. It
 * starts where the pilot release is, with synthetic tasks made through the pilot's own functions.
 * The tests build on each other.
 */
const release = (file: string) => readFileSync(join(process.cwd(), 'supabase/release', file), 'utf8');
const ME = ACCOUNTS.owner.id;

let stack: Stack;
let owner: SupabaseClient, other: SupabaseClient;
let dump: string;
let before: unknown[];
let preflight: { owner_id: string; tasks: number; completed: number; fingerprint: string }[];
const ids: Record<string, string> = {};

const rows = async (text: string, args: unknown[] = []) => (await stack.db.query(text, args)).rows;
const pilotRows = () => rows('select * from nudge_pilot_tasks order by owner_id, id');
const cutover = async (id = ME) => (await rows('select nudge_private.cutover($1) as r', [id]))[0].r;
const verify = async () => (await rows(release('verify.sql'))) as { check: string; ok: boolean; detail: string }[];
const personal = () => createSupabaseRepositories(owner, 'personal');

// What the previous web build sends.
const pilotCreate = (client: SupabaseClient, title: string, note = '', due: string | null = null) => {
  const id = crypto.randomUUID();
  ids[title] = id;
  return client.rpc('nudge_pilot_create', { p_id: id, p_title: title, p_note: note, p_due_on: due });
};
const pilotUpdate = (client: SupabaseClient, title: string, revision: number, note: string, due: string | null, done: boolean) =>
  client.rpc('nudge_pilot_update', { p_id: ids[title], p_expected_revision: revision, p_title: title, p_note: note, p_due_on: due, p_completed: done });

beforeAll(async () => {
  stack = await startStack({ pilotOnly: true });
  await stack.db.query('insert into nudge_private.pilot_members (user_id) values ($1), ($2)', [ME, ACCOUNTS.one.id]);
  owner = await signIn(stack, 'owner');
  other = await signIn(stack, 'one');
  const made = [
    await pilotCreate(owner, 'Dated', 'A note\nwith | two lines, عربي', '2026-12-23'),
    await pilotCreate(owner, 'Done', 'kept', '2026-12-20'),
    await pilotCreate(owner, 'Reopened', '', '2026-12-21'),
    await pilotCreate(owner, 'No date'),
    await pilotCreate(owner, 'No date, done'),
    await pilotCreate(owner, 'T'.repeat(160), 'n'.repeat(2000), '2027-01-01'),
    await pilotCreate(other, 'Someone else’s task'),
    await pilotUpdate(owner, 'Done', 1, 'kept', '2026-12-20', true),
    await pilotUpdate(owner, 'Reopened', 1, '', '2026-12-21', true),
    await pilotUpdate(owner, 'Reopened', 2, '', '2026-12-21', false),
    await pilotUpdate(owner, 'No date, done', 1, '', null, true),
  ];
  expect(made.map((r) => r.error)).toEqual(made.map(() => null));
  before = await pilotRows();
});
afterAll(() => stack?.stop());

describe('before', () => {
  it('counts the tasks per account and backs everything up', async () => {
    preflight = (await rows(release('preflight.sql'))) as never;
    expect(preflight.find((r) => r.owner_id === ME)).toMatchObject({ tasks: 6, completed: 2, without_date: 2 });
    dump = join(stack.dir, 'before.dump');
    stack.tool('pg_dump', ['-Fc', '--schema=public', '--schema=nudge_private', '--schema=auth', '-f', dump, 'postgres']);
    expect(stack.tool('pg_restore', ['--list', dump])).toContain('nudge_pilot_tasks');
  });
});

describe('migrate', () => {
  it('changes no pilot data and leaves the previous web build working', async () => {
    await stack.upgrade();
    expect(await pilotRows()).toEqual(before);
    expect((await owner.rpc('nudge_pilot_access')).data).toBe(true);
    // Still able to save between the migration and the cutover.
    expect((await pilotUpdate(owner, 'Dated', 1, 'A note\nwith | two lines, عربي', '2026-12-23', false)).error).toBeNull();
    before = await pilotRows();
  });

  it('gives nobody access by itself', async () => {
    expect(await readAccess(owner)).toEqual({ isOwner: false, workspaces: [] });
    expect(await readAccess(other)).toEqual({ isOwner: false, workspaces: [] });
  });
});

describe('cut over', () => {
  it('cannot be run from the app', async () => {
    const { error } = await owner.schema('nudge_private' as never).rpc('cutover' as never, { p_owner: ME } as never);
    expect(error).not.toBeNull();
    const can = await rows("select has_function_privilege(r, f, 'execute') as can from unnest(array['anon','authenticated']) r, unnest(array['nudge_private.cutover(uuid)','nudge_private.cutover_undo()']) f");
    expect(can.map((r: { can: boolean }) => r.can)).toEqual([false, false, false, false]);
  });

  it('changes nothing when it fails', async () => {
    await expect(cutover(crypto.randomUUID())).rejects.toThrow('No account');
    // A different task that already has the id of a pilot task.
    await stack.db.query("insert into nudge_tasks (workspace_id, id, title, week_start) values ('personal', $1, 'In the way', '2026-12-21')", [ids.Done]);
    await expect(cutover()).rejects.toThrow('already has a different task');
    expect(await rows('select id from nudge_tasks')).toEqual([{ id: ids.Done }]);
    expect(await rows('select * from nudge_private.app_owner')).toEqual([]);
    expect((await pilotUpdate(owner, 'No date', 1, '', null, false)).error).toBeNull();
    await stack.db.query('delete from nudge_tasks');
    before = await pilotRows();
    preflight = (await rows(release('preflight.sql'))) as never;
  });

  it('carries every task over with its id, text, date and completion', async () => {
    expect(await cutover()).toEqual({ added: 6, updated: 0, keptNewerInApp: [], otherMembersTasksNotCarried: 1 });
    const checks = await verify();
    expect(checks).toHaveLength(7);
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks[0].detail).toBe('6 tasks, 2 completed');
    expect(checks[1].detail).toBe(preflight.find((r) => r.owner_id === ME)!.fingerprint);
    expect(await pilotRows()).toEqual(before);
  });

  it('shows them in the new app’s own lists', async () => {
    const { tasks } = personal();
    expect((await tasks.listByDate('2026-12-23')).map((t) => [t.id, t.title, t.notes, t.status, t.source])).toEqual([[ids.Dated, 'Dated', 'A note\nwith | two lines, عربي', 'pending', 'manual']]);
    expect((await tasks.listByDate('2026-12-23'))[0].weekStart).toBe('2026-12-21');
    expect((await tasks.listCompleted('2000-01-01T00:00:00Z', '2100-01-01T00:00:00Z')).map((t) => t.id).sort()).toEqual([ids.Done, ids['No date, done']].sort());
    expect((await tasks.get(ids.Reopened))?.status).toBe('pending');
    expect((await tasks.listUnscheduled('2100-01-04', true)).map((t) => t.id)).toEqual([ids['No date']]);
  });

  it('keeps the other member’s task out of the shared space, and gives them nothing', async () => {
    expect(await rows("select 1 from nudge_tasks where title like 'Someone%'")).toEqual([]);
    expect((await readAccess(other)).workspaces).toEqual([]);
    expect((await other.from('nudge_tasks').select()).data).toEqual([]);
    expect((await listIdentities(owner)).filter((p) => p.workspaces.length > 0).map((p) => p.userId)).toEqual([ME]);
    expect((await signedOut(stack).from('nudge_tasks').select()).error?.code).toBe('42501');
  });

  it('stops saves from the previous web build but lets it read', async () => {
    expect((await pilotCreate(owner, 'Too late')).error?.code).toBe('42501');
    expect((await pilotUpdate(owner, 'Dated', 2, 'too late', null, true)).error?.code).toBe('42501');
    expect((await owner.from('nudge_pilot_tasks').select('id')).data).toHaveLength(6);
  });

  it('can be run again without repeating anything', async () => {
    const all = await rows('select * from nudge_tasks order by id');
    expect(await cutover()).toMatchObject({ added: 0, updated: 0, keptNewerInApp: [] });
    expect(await rows('select * from nudge_tasks order by id')).toEqual(all);
    await expect(cutover(ACCOUNTS.one.id)).rejects.toThrow('already the owner');
  });
});

describe('recover', () => {
  it('goes back to the previous web build with every pilot task intact', async () => {
    // Work done in the new app before going back.
    await personal().tasks.update(ids.Done, { notes: 'edited in the new app' });
    await personal().tasks.update(ids.Reopened, { status: 'completed', completedAt: '2026-12-23T10:00:00.000Z' });
    await stack.db.query('select nudge_private.cutover_undo()');
    expect(await pilotRows()).toEqual(before);
    expect((await pilotCreate(owner, 'Made after going back')).error).toBeNull();
    expect((await pilotUpdate(owner, 'Dated', 2, 'changed after going back', '2026-12-24', true)).error).toBeNull();
    expect((await pilotUpdate(owner, 'Done', 2, 'changed in both', '2026-12-20', true)).error).toBeNull();
  });

  it('goes forward again, merging, and reports what changed on both sides', async () => {
    expect(await cutover()).toMatchObject({ added: 1, updated: 1, keptNewerInApp: [ids.Done] });
    const { tasks } = personal();
    expect(await tasks.get(ids.Dated)).toMatchObject({ notes: 'changed after going back', taskDate: '2026-12-24', status: 'completed' });
    expect(await tasks.get(ids.Done)).toMatchObject({ notes: 'edited in the new app' });
    expect(await tasks.get(ids.Reopened)).toMatchObject({ status: 'completed' });
    expect((await pilotCreate(owner, 'Closed again')).error?.code).toBe('42501');
  });

  it('restores the backup into an empty database, identical to the original', async () => {
    await stack.db.query('create database restored');
    stack.tool('pg_restore', ['--clean', '--if-exists', '--exit-on-error', '-d', 'restored', dump]);
    const restored = stack.connect('restored');
    try {
      const [mine] = (await restored.query(release('preflight.sql'))).rows.filter((r) => r.owner_id === ME);
      expect(mine).toMatchObject({ tasks: 6, completed: 2, fingerprint: preflight.find((r) => r.owner_id === ME)!.fingerprint });
      expect((await restored.query("select to_regclass('public.nudge_tasks') as t")).rows).toEqual([{ t: null }]);
      expect((await restored.query("select relrowsecurity as on from pg_class where relname = 'nudge_pilot_tasks'")).rows).toEqual([{ on: true }]);
    } finally {
      await restored.end();
    }
  });
});
