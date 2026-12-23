import { describe, expect, it } from 'vitest';
import { followUpDraft } from '@/domain/reminders';
import { emptyDraft } from '@/domain/tasks';
import { createLocalRepositories, type KeyValueStore } from './local';

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

describe('local repositories', () => {
  it('keeps each workspace separate in the same store', async () => {
    const store = memoryStore();
    const office = createLocalRepositories(store, 'daybook.dev.v1');
    const personal = createLocalRepositories(store, 'daybook.dev.personal.v1');
    await office.tasks.create({ ...emptyDraft('2026-11-11'), title: 'Quarterly report' });
    await personal.tasks.create({ ...emptyDraft('2026-11-11'), title: 'Buy groceries' });
    await personal.settings.set('workingDays', '1,2,3,4,5,6,7');
    expect((await office.tasks.listByDate('2026-11-11')).map((t) => t.title)).toEqual(['Quarterly report']);
    expect((await personal.tasks.listByDate('2026-11-11')).map((t) => t.title)).toEqual(['Buy groceries']);
    expect((await office.settings.getAll()).workingDays).toBeUndefined();
    // Data saved before workspaces existed is the office workspace (the default key).
    expect(await createLocalRepositories(store).tasks.listByDate('2026-11-11')).toHaveLength(1);
  });

  it('persists tasks across repository instances', async () => {
    const store = memoryStore();
    const created = await createLocalRepositories(store).tasks.create({ ...emptyDraft('2026-11-11'), title: 'Write report' });
    const reloaded = await createLocalRepositories(store).tasks.listByDate('2026-11-11');
    expect(reloaded.map((t) => t.id)).toEqual([created.id]);
    expect(reloaded[0].status).toBe('pending');
  });

  it('moves a task to another date without losing its fields', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    const task = await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Move me', description: 'keep', estimatedMinutes: 90 });
    await tasks.update(task.id, { taskDate: '2026-11-12' });
    expect(await tasks.listByDate('2026-11-11')).toHaveLength(0);
    const [moved] = await tasks.listByDate('2026-11-12');
    expect(moved).toMatchObject({ title: 'Move me', description: 'keep', estimatedMinutes: 90 });
  });

  it('lists only pending earlier tasks as overdue', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    const late = await tasks.create({ ...emptyDraft('2026-11-10'), title: 'Late' });
    const done = await tasks.create({ ...emptyDraft('2026-11-10'), title: 'Done' });
    await tasks.update(done.id, { status: 'completed', completedAt: new Date().toISOString() });
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Today' });
    expect((await tasks.listOverdue('2026-11-11')).map((t) => t.id)).toEqual([late.id]);
  });

  it('hides deleted tasks and rejects updates to them', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    const task = await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Gone' });
    await tasks.remove(task.id);
    expect(await tasks.listByDate('2026-11-11')).toHaveLength(0);
    await expect(tasks.update(task.id, { title: 'x' })).rejects.toThrow();
  });

  it('saves one note per day and stores settings', async () => {
    const { notes, settings } = createLocalRepositories(memoryStore());
    await notes.save('2026-11-10', 'first');
    await notes.save('2026-11-10', 'second');
    expect((await notes.get('2026-11-10'))?.note).toBe('second');
    expect(await notes.get('2026-11-11')).toBeNull();
    await settings.set('theme', 'dark');
    expect(await settings.getAll()).toEqual({ theme: 'dark' });
  });

  it('lists unscheduled tasks per week and carries pending ones forward', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    const base = { ...emptyDraft(null), taskDate: null };
    const old = await tasks.create({ ...base, title: 'Old', weekStart: '2026-11-02' });
    const oldDone = await tasks.create({ ...base, title: 'Old done', weekStart: '2026-11-02' });
    await tasks.update(oldDone.id, { status: 'completed' });
    const current = await tasks.create({ ...base, title: 'Now', weekStart: '2026-11-09' });
    await tasks.create({ ...base, title: 'Later', weekStart: '2026-11-16' });
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Dated' });

    expect((await tasks.listUnscheduled('2026-11-09', false)).map((t) => t.id)).toEqual([current.id]);
    expect((await tasks.listUnscheduled('2026-11-09', true)).map((t) => t.id).sort()).toEqual([old.id, current.id].sort());
  });

  it('keeps fields when a task is dragged to Unscheduled and back', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    const task = await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Drag', notes: 'n', actualMinutes: 15 });
    await tasks.update(task.id, { taskDate: null, weekStart: '2026-11-09', sortOrder: 5 });
    await tasks.update(task.id, { taskDate: '2026-11-13', weekStart: '2026-11-09', sortOrder: 7 });
    const [moved] = await tasks.listByDate('2026-11-13');
    expect(moved).toMatchObject({ title: 'Drag', notes: 'n', actualMinutes: 15, sortOrder: 7 });
  });

  it('creates tasks with an explicit sort order', async () => {
    const { tasks } = createLocalRepositories(memoryStore());
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'Second' }, 2);
    await tasks.create({ ...emptyDraft('2026-11-11'), title: 'First' }, 1);
    expect((await tasks.listByDate('2026-11-11')).map((t) => t.title)).toEqual(['First', 'Second']);
  });

  it('stores, updates and soft-deletes reminders', async () => {
    const store = memoryStore();
    const { reminders } = createLocalRepositories(store);
    const r = await reminders.create(followUpDraft('Design review', '2026-11-11'));
    expect(r.status).toBe('active');
    await reminders.update(r.id, { status: 'replied' });
    expect((await createLocalRepositories(store).reminders.list())[0].status).toBe('replied');
    await reminders.remove(r.id);
    expect(await reminders.list()).toEqual([]);
  });

  it('stores, renames and soft-deletes custom reminder types', async () => {
    const store = memoryStore();
    const { reminderTypes } = createLocalRepositories(store);
    const type = await reminderTypes.create('Approval');
    await reminderTypes.rename(type.id, 'Sign-off');
    expect((await createLocalRepositories(store).reminderTypes.list()).map((t) => t.name)).toEqual(['Sign-off']);
    await reminderTypes.remove(type.id);
    expect(await reminderTypes.list()).toEqual([]);
  });
});
