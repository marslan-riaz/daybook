import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connectHosted } from '@/data';
import { createSupabaseRepositories, userPreferences } from '@/data/repositories/supabase';
import { todayKey, weekStartOf } from '@/domain/time';
import { draft, signIn } from './helpers';
import { ACCOUNTS, startStack, type Stack } from './stack.mjs';

let stack: Stack;
let tasks: typeof import('@/stores/taskStore').useTaskStore;
let spaces: typeof import('@/stores/workspaceStore').useWorkspaceStore;
let settings: typeof import('@/stores/settingsStore').useSettingsStore;
const today = todayKey();
const mine = (title: string) => draft({ title, taskDate: today, weekStart: weekStartOf(today) });

beforeAll(async () => {
  stack = await startStack();
  const client = await signIn(stack, 'owner');
  connectHosted({ workspaces: ['office', 'personal', 'agents'], open: (id) => createSupabaseRepositories(client, id), preferences: userPreferences(client, ACCOUNTS.owner.id) }, 'office');
  // As in the hosted app: the stores load only after the storage is connected.
  ({ useTaskStore: tasks } = await import('@/stores/taskStore'));
  ({ useWorkspaceStore: spaces } = await import('@/stores/workspaceStore'));
  ({ useSettingsStore: settings } = await import('@/stores/settingsStore'));
  await createSupabaseRepositories(client, 'personal').tasks.create(mine('Personal one'));
  await settings.getState().load();
});
afterAll(() => stack?.stop());
afterEach(async () => {
  stack.control.hook = null;
  await spaces.getState().switchTo('office');
});

const where = async (title: string) => (await stack.db.query('select workspace_id from nudge_tasks where title = $1 and deleted_at is null', [title])).rows.map((r: { workspace_id: string }) => r.workspace_id);
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('switching space with work in flight', () => {
  it('saves a new task to the space it was made in', async () => {
    stack.control.hook = (r) => (r.method === 'POST' && r.path === 'nudge_tasks' ? delay(300) : null);
    const saving = tasks.getState().addTask(mine('Made in Office'));
    const switching = spaces.getState().switchTo('personal');
    await Promise.all([saving, switching]);
    expect(await where('Made in Office')).toEqual(['office']);
    expect(spaces.getState().active).toBe('personal');
    expect(tasks.getState().tasks.map((t) => t.title)).toEqual(['Personal one']);
  });

  it('saves an edit to the right space and reports a failure after the switch', async () => {
    const task = (await tasks.getState().addTask(mine('Edit in Office')))!;
    stack.control.hook = (r) => (r.method === 'PATCH' ? delay(300) : null);
    const saving = tasks.getState().updateTask(task.id, { notes: 'kept' }, task);
    await spaces.getState().switchTo('personal');
    expect(await saving).toBe(true);
    expect((await stack.db.query('select workspace_id, notes from nudge_tasks where id = $1', [task.id])).rows).toEqual([{ workspace_id: 'office', notes: 'kept' }]);

    await spaces.getState().switchTo('office');
    stack.control.hook = async (r) => {
      if (r.method !== 'PATCH') return null;
      await delay(500);
      return 'drop';
    };
    const failing = tasks.getState().updateTask(task.id, { notes: 'lost' });
    await spaces.getState().switchTo('personal');
    expect(await failing).toBe(false);
    expect(tasks.getState().error).toContain('Couldn’t reach Nudge');
  });

  it('never shows a slow answer from the previous space', async () => {
    stack.control.hook = (r) => (r.path === 'nudge_tasks' && r.search.includes('workspace_id=eq.office') ? delay(400) : null);
    const slow = tasks.getState().refresh();
    await spaces.getState().switchTo('personal');
    await slow;
    expect(tasks.getState().tasks.map((t) => t.title)).toEqual(['Personal one']);
  });

  it('remembers the open space for the account, not in this browser', async () => {
    await spaces.getState().switchTo('personal');
    await delay(100);
    const { rows } = await stack.db.query("select value from nudge_user_settings where key = 'activeWorkspace'");
    expect(rows).toEqual([{ value: 'personal' }]);
  });

  it('leaves a space that is taken away', async () => {
    await spaces.getState().setAvailable(['personal', 'agents']);
    expect(spaces.getState().active).toBe('personal');
    expect(spaces.getState().available.map((w) => w.id)).toEqual(['personal', 'agents']);
    await spaces.getState().setAvailable(['office', 'personal', 'agents']);
  });
});

describe('repeating tasks and Quick Import', () => {
  it('generates copies once and keeps shared settings with the person', async () => {
    await tasks.getState().addRepeatingTask(mine('Daily'), { kind: 'daily', intervalDays: 1, weekdays: [] });
    await tasks.getState().ensureRange(today, today);
    const { rows } = await stack.db.query("select count(*)::int n from nudge_tasks where title = 'Daily' and occurrence_date is not null group by occurrence_date");
    expect(rows.every((r: { n: number }) => r.n === 1)).toBe(true);
    await settings.getState().setDisplayName('Sam');
    expect((await stack.db.query("select value from nudge_user_settings where key = 'displayName'")).rows).toEqual([{ value: 'Sam' }]);
    expect((await stack.db.query("select count(*)::int n from nudge_settings where key = 'displayName'")).rows).toEqual([{ n: 0 }]);
  });

  it('says how much of an interrupted import got in', async () => {
    let sent = 0;
    stack.control.hook = (r) => (r.method === 'POST' && r.path === 'nudge_tasks' && ++sent > 2 ? 'drop' : null);
    const items = ['I-1', 'I-2', 'I-3'].map((title) => ({ title, estimatedMinutes: 0, priority: 'medium' as const }));
    expect(await tasks.getState().addWeeklyTasks(items as never, weekStartOf(today))).toBe(2);
    expect(tasks.getState().error).toContain('2 of 3 tasks were added');
  });
});
