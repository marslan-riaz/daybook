import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyValueStore } from '@/data/repositories/local';
import { seriesDraft, templateFromDraft } from '@/domain/recurrence';
import { emptyDraft } from '@/domain/tasks';
import { shiftDateKey, todayKey } from '@/domain/time';

// In-memory storage only. Reproduces the bug where switching spaces briefly placed Office's
// repeating tasks with Personal's working days (all seven), adding weekend copies.

const memoryStore = (): KeyValueStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T12:00:00`).getDay());

describe('repeating tasks and workspace switching', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('window', { localStorage: memoryStore(), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("never places Office's copies with another space's working days", async () => {
    const data = await import('@/data');
    const { useSettingsStore } = await import('./settingsStore');
    const { useLeaveStore } = await import('./leaveStore');
    const { ensureOccurrences } = await import('./occurrences');
    const { useWorkspaceStore } = await import('./workspaceStore');

    const today = todayKey();
    const end = shiftDateKey(today, 20);
    data.setActiveWorkspace('office');
    const office = await data.getRepositoriesFor('office');
    await office.series.create(
      seriesDraft(templateFromDraft({ ...emptyDraft(today), title: 'Daily stand-up' }), { kind: 'daily', intervalDays: 1, weekdays: [] }, today),
    );
    await Promise.all([useSettingsStore.getState().load(), useLeaveStore.getState().load()]);
    useWorkspaceStore.setState({ active: 'office' });
    expect(useSettingsStore.getState().workingDays).toEqual([1, 2, 3, 4, 5]);

    // Mid-switch: Personal is active and its seven working days are loaded, while a screen
    // that started on Office still asks for Office's copies.
    data.setActiveWorkspace('personal');
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().workingDays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(await ensureOccurrences(office, today, end)).toBe(0);
    expect((await office.tasks.listInRange(today, end)).filter((t) => isWeekend(t.taskDate!))).toEqual([]);

    // A full switch back to Office places the copies on Office's working days only.
    await useWorkspaceStore.getState().switchTo('personal').catch(() => {});
    await useWorkspaceStore.getState().switchTo('office');
    await ensureOccurrences(office, today, end);
    const copies = await office.tasks.listInRange(today, end);
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.filter((t) => isWeekend(t.taskDate!))).toEqual([]);
  });
});
