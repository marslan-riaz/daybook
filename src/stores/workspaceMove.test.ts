import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalRepositories, type KeyValueStore } from '@/data/repositories/local';
import type { Repositories } from '@/data/repositories/types';
import { ensureOccurrences } from './occurrences';
import { seriesDraft, templateFromDraft } from '@/domain/recurrence';
import { emptyDraft } from '@/domain/tasks';
import { processBridgeRequest } from './bridge';
import { moveTaskBetween } from './workspaceMove';

// In-memory stores only.
const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

function spaces() {
  const store = memoryStore();
  return {
    office: createLocalRepositories(store, 'daybook.dev.v1'),
    personal: createLocalRepositories(store, 'daybook.dev.personal.v1'),
    agents: createLocalRepositories(store, 'daybook.dev.agents.v1'),
  };
}

const live = async (repos: Repositories) => (await repos.backup.exportAll()).tasks.filter((t) => !t.deletedAt);

describe('moving a task between workspaces', () => {
  it('keeps the id and every field, moves its images, and removes it from the source', async () => {
    const { office, agents } = spaces();
    const task = await office.tasks.create({
      ...emptyDraft('2026-12-17'),
      title: 'Write the report',
      description: 'Q4',
      notes: 'Ask finance',
      startTime: '10:00',
      estimatedMinutes: 120,
      actualMinutes: 35,
      priority: 'high',
      category: 'Reports',
    });
    await office.tasks.update(task.id, { status: 'completed', completedAt: '2026-12-17T12:00:00.000Z' });
    const image = await office.attachments.add(task.id, 'chart.png', `attachments/${task.id}/x.png`);
    const before = (await office.tasks.get(task.id))!;

    await moveTaskBetween(office, agents, task.id);

    const moved = (await agents.tasks.get(task.id))!;
    const { updatedAt: _a, ...movedFields } = moved;
    const { updatedAt: _b, ...beforeFields } = before;
    expect(movedFields).toEqual(beforeFields);
    expect(await agents.attachments.listForTask(task.id)).toEqual([image]);
    expect(await office.tasks.get(task.id)).toBeNull();
    // Soft-deleted in the source, not erased.
    expect((await office.backup.exportAll()).tasks.find((t) => t.id === task.id)?.deletedAt).toBeTruthy();
    expect(await live(office)).toHaveLength(0);
    expect(await live(agents)).toHaveLength(1);
  });

  it('can move a task back and forth without losing or doubling it', async () => {
    const { office, personal, agents } = spaces();
    const task = await personal.tasks.create({ ...emptyDraft('2026-12-17'), title: 'Round trip' });
    await moveTaskBetween(personal, office, task.id);
    await moveTaskBetween(office, agents, task.id);
    await moveTaskBetween(agents, personal, task.id);
    expect((await live(personal)).map((t) => t.title)).toEqual(['Round trip']);
    expect(await live(office)).toHaveLength(0);
    expect(await live(agents)).toHaveLength(0);
  });

  it('moves one occurrence of a repeating task as a one-off, and the series does not recreate it', async () => {
    const { office, personal } = spaces();
    const today = new Date().toISOString().slice(0, 10);
    const series = await office.series.create(
      seriesDraft(templateFromDraft({ ...emptyDraft(today), title: 'Stand-up' }), { kind: 'daily', intervalDays: 1, weekdays: [] }, today),
    );
    await ensureOccurrences(office, today, today, { workingDays: [1, 2, 3, 4, 5, 6, 7], leaves: [] });
    const [occurrence] = await office.tasks.listByDate(today);
    expect(occurrence.seriesId).toBe(series.id);

    await moveTaskBetween(office, personal, occurrence.id);
    expect(await personal.tasks.get(occurrence.id)).toMatchObject({ seriesId: null, occurrenceDate: null });
    await ensureOccurrences(office, today, today, { workingDays: [1, 2, 3, 4, 5, 6, 7], leaves: [] });
    expect(await office.tasks.listByDate(today)).toHaveLength(0);
  });

  it('keeps a bridge task trackable in its new space, and a replay in the old one makes no duplicate', async () => {
    const { office, personal } = spaces();
    const storageFor = async (w: string) => (w === 'office' ? office : personal);
    const id = randomUUID();
    const body = JSON.stringify({
      version: 1,
      id,
      workspace: 'personal',
      type: 'create_task',
      params: { agent: 'Claude', title: 'From the agent', scheduledDate: '2026-12-17' },
    });
    const created = await processBridgeRequest(body, id, storageFor);
    if (!created.ok) throw new Error(created.error.message);
    const { taskId } = created.result as { taskId: string };

    await moveTaskBetween(personal, office, taskId);
    expect(await office.tasks.get(taskId)).toMatchObject({ source: 'agent', agentName: 'Claude' });

    const statusId = randomUUID();
    const status = await processBridgeRequest(
      JSON.stringify({ version: 1, id: statusId, workspace: 'office', type: 'get_task_status', params: { taskId } }),
      statusId,
      storageFor,
    );
    expect(status.ok && status.result).toMatchObject({ taskId, status: 'pending' });

    const replay = await processBridgeRequest(body, id, storageFor);
    expect(replay.ok && replay.result).toEqual({ taskId, replayed: true });
    expect(await live(personal)).toHaveLength(0);
    expect(await live(office)).toHaveLength(1);
  });

  it('refuses to move a task that no longer exists, changing nothing', async () => {
    const { office, personal } = spaces();
    await expect(moveTaskBetween(office, personal, randomUUID())).rejects.toThrow('no longer exists');
    expect(await live(personal)).toHaveLength(0);
  });
});

describe('moving several tasks at once (Daily Tasks select mode)', () => {
  const storage = memoryStore();
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('window', { localStorage: storage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('moves the ticked tasks only, counts a task that cannot be moved, and leaves the rest', async () => {
    const data = await import('@/data');
    const { useTaskStore } = await import('./taskStore');
    data.setActiveWorkspace('personal');
    const personal = await data.getRepositoriesFor('personal');
    const agents = await data.getRepositoriesFor('agents');
    const made = [];
    for (const title of ['One', 'Two', 'Three', 'Stays']) made.push(await personal.tasks.create({ ...emptyDraft('2026-12-17'), title }));
    const ticked = made.slice(0, 3).map((t) => t.id);

    const result = await useTaskStore.getState().moveManyToWorkspace([...ticked, randomUUID()], 'agents');
    expect(result).toEqual({ moved: 3, failed: 1 });
    expect((await live(agents)).map((t) => t.title).sort()).toEqual(['One', 'Three', 'Two']);
    expect((await live(personal)).map((t) => t.title)).toEqual(['Stays']);
    expect(useTaskStore.getState().error).toContain('1 task could not be moved');

    // Moving to the space that is already open does nothing.
    expect(await useTaskStore.getState().moveManyToWorkspace([made[3].id], 'personal')).toEqual({ moved: 0, failed: 0 });
    expect(await live(personal)).toHaveLength(1);
  });
});
