import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Repositories } from '@/data/repositories/types';
import { createSupabaseRepositories, userPreferences } from '@/data/repositories/supabase';
import { ChangedElsewhereError } from '@/domain/merge';
import { draftFromTask } from '@/domain/tasks';
import type { SeriesDraft, Task } from '@/domain/types';
import { moveTaskBetween } from '@/stores/workspaceMove';
import { draft, signIn } from './helpers';
import { ACCOUNTS, startStack, type Stack } from './stack.mjs';

let stack: Stack;
let client: SupabaseClient;
/** Two devices on the same space, and another space. */
let a: Repositories, b: Repositories, other: Repositories;

beforeAll(async () => {
  stack = await startStack();
  client = await signIn(stack, 'owner');
  a = createSupabaseRepositories(client, 'office');
  b = createSupabaseRepositories(await signIn(stack, 'owner'), 'office');
  other = createSupabaseRepositories(client, 'agents');
});
afterAll(() => stack?.stop());
afterEach(() => {
  stack.control.hook = null;
});

const series: SeriesDraft = { title: 'Standup', description: '', notes: '', startTime: '09:00', estimatedMinutes: 15, priority: 'high', category: 'Team', kind: 'days', intervalDays: 1, weekdays: [1, 3], startDate: '2026-12-23', endDate: null };
const count = async (title: string) => Number((await stack.db.query('select count(*) from nudge_tasks where title = $1', [title])).rows[0].count);

describe('tasks', () => {
  it('keeps every desktop field', async () => {
    const full = draft({ title: 'All fields', description: 'd\n\ne', notes: 'n', startTime: '14:05', estimatedMinutes: 90, actualMinutes: 12, priority: 'urgent', category: 'عمل' });
    const made = await a.tasks.create(full, 1234.5);
    expect(draftFromTask(made)).toEqual(full);
    expect(made).toMatchObject({ sortOrder: 1234.5, status: 'pending', source: 'manual', agentName: null, seriesId: null, timerStartedAt: null });
    expect(made.updatedAt).toBe(made.createdAt);
    const at = '2026-12-23T10:11:12.345Z';
    const done = await a.tasks.update(made.id, { status: 'completed', completedAt: at, timerStartedAt: at });
    expect(done).toMatchObject({ completedAt: at, timerStartedAt: at });
    expect(await b.tasks.get(made.id)).toEqual(done);
    expect((await a.tasks.listCompleted('2026-12-23T00:00:00Z', '2026-12-24T00:00:00Z')).map((t) => t.id)).toContain(made.id);
    expect((await a.tasks.listRunningTimers()).map((t) => t.id)).toEqual([made.id]);
    await a.tasks.remove(made.id);
    expect(await b.tasks.get(made.id)).toBeNull();
  });

  it('lists by day, range, overdue and unscheduled week', async () => {
    const titles = async (p: Promise<Task[]>) => (await p).map((t) => t.title).filter((t) => t.startsWith('L-'));
    await a.tasks.create(draft({ title: 'L-day', taskDate: '2027-01-05', weekStart: '2027-01-04' }));
    await a.tasks.create(draft({ title: 'L-old', taskDate: '2026-01-05', weekStart: '2026-01-05' }));
    await a.tasks.create(draft({ title: 'L-week', taskDate: null, weekStart: '2027-01-05' }));
    await a.tasks.create(draft({ title: 'L-earlier', taskDate: null, weekStart: '2026-12-28' }));
    expect(await titles(a.tasks.listByDate('2027-01-05'))).toEqual(['L-day']);
    expect(await titles(a.tasks.listInRange('2027-01-01', '2027-01-31'))).toEqual(['L-day']);
    expect(await titles(a.tasks.listOverdue('2026-02-01'))).toEqual(['L-old']);
    expect(await titles(a.tasks.listUnscheduled('2027-01-04', false))).toEqual(['L-week']);
    expect((await titles(a.tasks.listUnscheduled('2027-01-04', true))).sort()).toEqual(['L-earlier', 'L-week']);
  });

  it('searches literally', async () => {
    await a.tasks.create(draft({ title: 'Budget 50% cut', notes: 'a_b*c' }));
    await a.tasks.create(draft({ title: 'Budget 501' }));
    expect((await a.tasks.search('50%', 10)).map((t) => t.title)).toEqual(['Budget 50% cut']);
    expect(await a.tasks.search('a_b*c', 10)).toHaveLength(1);
    expect(await a.tasks.search('BUDGET', 10)).toHaveLength(2);
  });

  it('reads past Supabase’s 1000-row limit', async () => {
    await stack.db.query(`insert into nudge_tasks (workspace_id, id, title, task_date, week_start) select 'personal', gen_random_uuid(), 'n' || g, '2026-12-23', '2026-12-21' from generate_series(1, 2300) g`);
    const personal = createSupabaseRepositories(client, 'personal');
    expect(new Set((await personal.tasks.listPending()).map((t) => t.id)).size).toBe(2300);
    expect((await personal.backup.exportAll()).tasks).toHaveLength(2300);
  });
});

describe('several devices', () => {
  it('merges changes to different fields', async () => {
    const task = await a.tasks.create(draft({ title: 'Merge me' }));
    await b.tasks.get(task.id);
    await a.tasks.update(task.id, { notes: 'from a' });
    const merged = await b.tasks.update(task.id, { ...draftFromTask(task), priority: 'high' }, task);
    expect(merged).toMatchObject({ notes: 'from a', priority: 'high' });
  });

  it('refuses a clash on the same field and keeps the first save', async () => {
    const task = await a.tasks.create(draft({ title: 'Clash' }));
    await a.tasks.update(task.id, { title: 'First' });
    // Even when this device already read the newer copy, the edit was based on the old one.
    await b.tasks.get(task.id);
    await expect(b.tasks.update(task.id, { title: 'Second' }, task)).rejects.toBeInstanceOf(ChangedElsewhereError);
    expect((await a.tasks.get(task.id))?.title).toBe('First');
    expect((await b.tasks.update(task.id, { title: 'Second' })).title).toBe('Second');
  });

  it('never loses logged minutes', async () => {
    const task = await a.tasks.create(draft({ title: 'Minutes' }));
    await a.tasks.update(task.id, { actualMinutes: 10 }, task);
    await expect(b.tasks.update(task.id, { actualMinutes: 5 }, task)).rejects.toBeInstanceOf(ChangedElsewhereError);
  });

  it('does not bring back a deleted task', async () => {
    const task = await a.tasks.create(draft({ title: 'Gone' }));
    await b.tasks.get(task.id);
    await a.tasks.remove(task.id);
    await expect(b.tasks.update(task.id, { title: 'Back' })).rejects.toThrow('no longer exists');
  });

  it('saves again after an older list arrives late', async () => {
    const task = await a.tasks.create(draft({ title: 'Late list', taskDate: '2027-03-01', weekStart: '2027-03-01' }));
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    // Hold the reply, not the request: the server has already answered with the old copy.
    const answered = new Promise<void>((done) => {
      stack.control.hook = (r) =>
        r.method === 'GET' && r.search.includes('task_date=eq.2027-03-01')
          ? () => {
              done();
              return held;
            }
          : null;
    });
    const list = a.tasks.listByDate('2027-03-01');
    await answered;
    await a.tasks.update(task.id, { title: 'Saved' }, task);
    release();
    expect((await list)[0].title).toBe('Late list');
    expect((await a.tasks.update(task.id, { title: 'Saved twice' })).title).toBe('Saved twice');
  });
});

describe('unreliable connection', () => {
  it('does not add a task twice when the reply was lost', async () => {
    stack.control.hook = (r) => (r.method === 'POST' && r.path === 'nudge_tasks' ? 'drop-reply' : null);
    await expect(a.tasks.create(draft({ title: 'Lost reply' }), 5)).rejects.toThrow('Couldn’t reach Nudge');
    expect(await count('Lost reply')).toBe(1);
    stack.control.hook = null;
    const again = await a.tasks.create(draft({ title: 'Lost reply' }), 6);
    expect(again.title).toBe('Lost reply');
    expect(await count('Lost reply')).toBe(1);
    // A deliberate second task with the same text is still possible.
    await a.tasks.create(draft({ title: 'Lost reply' }), 7);
    expect(await count('Lost reply')).toBe(2);
  });

  it('reports a failed save and changes nothing', async () => {
    const task = await a.tasks.create(draft({ title: 'Offline' }));
    stack.control.hook = (r) => (r.method === 'PATCH' ? 'drop' : null);
    await expect(a.tasks.update(task.id, { title: 'Nope' })).rejects.toThrow('Couldn’t reach Nudge');
    stack.control.hook = null;
    expect((await b.tasks.get(task.id))?.title).toBe('Offline');
  });

  it('ends with the last value typed in a setting', async () => {
    const prefs = userPreferences(client, ACCOUNTS.owner.id);
    let first = true;
    stack.control.hook = async (r) => {
      if (r.path === 'nudge_user_settings' && r.method === 'POST' && first) {
        first = false;
        await new Promise((done) => setTimeout(done, 200));
      }
    };
    await Promise.all(['S', 'Sa', 'Sam'].map((value) => prefs.set('displayName', value)));
    expect((await prefs.getAll()).displayName).toBe('Sam');
  });
});

describe('repeating tasks', () => {
  it('makes one copy per date, even from two devices', async () => {
    const s = await a.series.create(series);
    expect(s).toMatchObject({ weekdays: [1, 3], startDate: '2026-12-23' });
    const made = await Promise.all([a, b].map((r) => r.tasks.createOccurrence(draft({ title: 'Occurrence' }), s.id, '2026-12-23')));
    expect(made.filter(Boolean)).toHaveLength(1);
    const copy = made.find(Boolean)!;
    expect(await a.tasks.discardGenerated(copy.id)).toBe(true);
    const second = (await a.tasks.createOccurrence(draft({ title: 'Occurrence' }), s.id, '2026-12-23'))!;
    await b.tasks.update(second.id, { notes: 'touched' });
    expect(await a.tasks.discardGenerated(second.id)).toBe(false);
    await a.tasks.remove(second.id);
    expect(await a.tasks.createOccurrence(draft({ title: 'Occurrence' }), s.id, '2026-12-23')).toBeNull();
    expect((await b.series.update(s.id, { endDate: '2026-12-31' })).endDate).toBe('2026-12-31');
  });
});

describe('everything else', () => {
  it('stores reminders, types, leaves and notes', async () => {
    const type = await a.reminderTypes.create('Call');
    expect((await a.reminderTypes.rename(type.id, 'Phone')).name).toBe('Phone');
    const r = await a.reminders.create({ title: 'Ask', type: type.id, notes: 'x', nextDueDate: '2026-12-24', dueTime: '08:30', repeatKind: 'daily', repeatInterval: 1, untilReplied: true });
    const sent = await a.reminders.update(r.id, { lastSentAt: '2026-12-23T08:00:00.000Z', snoozedUntil: '2026-12-23T10:30' });
    expect(await b.reminders.list()).toEqual([sent]);
    const leave = await a.leaves.create({ startDate: '2026-12-28', endDate: '2026-12-30', kind: 'annual', note: '' });
    expect((await b.leaves.update(leave.id, { startDate: '2026-12-28', endDate: '2026-12-31', kind: 'sick', note: 'flu' })).endDate).toBe('2026-12-31');
    await a.leaves.remove(leave.id);
    expect(await b.leaves.list()).toEqual([]);
  });

  it('protects an end-of-day note written on two devices', async () => {
    expect(await a.notes.get('2026-12-22')).toBeNull();
    await a.notes.save('2026-12-22', 'from a');
    await expect(b.notes.save('2026-12-22', 'from b')).rejects.toBeInstanceOf(ChangedElsewhereError);
    expect((await a.notes.get('2026-12-22'))?.note).toBe('from a');
    await b.notes.save('2026-12-22', 'from b');
    expect((await a.notes.get('2026-12-22'))?.note).toBe('from b');
  });

  it('allows one running agent run per task, and posts a bridge comment once', async () => {
    const task = await a.tasks.create(draft({ title: 'Run' }));
    const run = await a.runs.start(task.id, 'dry_run', '2000-01-01T00:00:00Z');
    expect(await b.runs.start(task.id, 'dry_run', '2000-01-01T00:00:00Z')).toBeNull();
    await a.runs.finish(run!.id, 'ready_for_review');
    expect((await b.runs.listForTask(task.id))[0].status).toBe('ready_for_review');
    const comment = { taskId: task.id, authorKind: 'agent' as const, authorName: 'x', body: 'hi' };
    const [c1, c2] = [await a.comments.add(comment, 'q1'), await b.comments.add(comment, 'q1')];
    expect(c1.id).toBe(c2.id);
    expect(await a.comments.listForTask(task.id)).toHaveLength(1);
  });

  it('moves a task to another space with everything on it', async () => {
    const task = await a.tasks.create(draft({ title: 'Mover', notes: 'keep', actualMinutes: 7 }));
    await a.attachments.add(task.id, 'p.png', 'data:image/png;base64,QUJD');
    await a.comments.add({ taskId: task.id, authorKind: 'user', authorName: 'me', body: 'hello' });
    await moveTaskBetween(a, other, task.id);
    expect(await a.tasks.get(task.id)).toBeNull();
    expect(await other.tasks.get(task.id)).toMatchObject({ title: 'Mover', notes: 'keep', actualMinutes: 7 });
    expect((await other.attachments.listForTask(task.id))[0].storedPath).toBe('data:image/png;base64,QUJD');
    expect((await other.comments.listForTask(task.id))[0].body).toBe('hello');
    await moveTaskBetween(other, a, task.id);
    expect(await a.tasks.get(task.id)).toMatchObject({ title: 'Mover' });
  });

  it('moves a task with a runner receipt, there and back, as a marked copy', async () => {
    const agents = createSupabaseRepositories(client, 'agents');
    const task = await agents.tasks.create(draft({ title: 'Checked' }));
    await stack.db.query("insert into nudge_comments (workspace_id, id, task_id, author_kind, author_name, body, request_id) values ('agents', gen_random_uuid(), $1, 'agent', 'Nudge Runner', 'VERIFIED', 'runner-result:' || gen_random_uuid())", [task.id]);
    await moveTaskBetween(agents, a, task.id);
    expect(await agents.tasks.get(task.id)).toBeNull();
    expect(await a.comments.listForTask(task.id)).toMatchObject([{ authorName: 'Nudge Runner (copy)', requestId: null, body: 'VERIFIED' }]);
    await moveTaskBetween(a, agents, task.id);
    expect((await agents.comments.listForTask(task.id)).map((c) => c.authorName).sort()).toEqual(['Nudge Runner', 'Nudge Runner (copy)']);
  });

  it('rejects files that are not images and images that are too large', async () => {
    const task = await a.tasks.create(draft({ title: 'Files' }));
    await expect(a.attachments.add(task.id, 'x.html', 'data:text/html;base64,AAAA')).rejects.toThrow('Only images');
    await expect(a.attachments.add(task.id, 'x.png', `data:image/png;base64,${'A'.repeat(7_000_001)}`)).rejects.toThrow('too large');
    expect(await a.attachments.listForTask(task.id)).toEqual([]);
  });

  it('backs up and restores a space, or changes nothing when the backup is bad', async () => {
    const before = await a.backup.exportAll();
    expect(before.tasks.length).toBeGreaterThan(5);
    const bad = { ...before, tasks: [{ ...before.tasks[0], priority: 'bogus' as never }] };
    await expect(a.backup.replaceAll(bad)).rejects.toThrow();
    const byId = (d: typeof before) => ({ ...d, tasks: [...d.tasks].sort((x, y) => x.id.localeCompare(y.id)) });
    expect(byId(await a.backup.exportAll())).toEqual(byId(before));
    const elsewhere = (await other.backup.exportAll()).tasks.length;
    await a.tasks.create(draft({ title: 'After backup' }));
    await a.backup.replaceAll(before);
    expect(byId(await b.backup.exportAll())).toEqual(byId(before));
    expect((await other.backup.exportAll()).tasks).toHaveLength(elsewhere);
  });
});
