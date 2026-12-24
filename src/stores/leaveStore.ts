import { create } from 'zustand';
import { useMemo } from 'react';
import { getActiveWorkspace, getRepositories, getRepositoriesFor } from '@/data';
import type { WorkspaceId } from '@/domain/workspaces';
import { ChangedElsewhereError, mergeEdits } from '@/domain/merge';
import { validateLeaveDraft, type Leave, type LeaveDraft, type WorkCalendar } from '@/domain/workCalendar';
import { useSettingsStore } from './settingsStore';

interface LeaveState {
  leaves: Leave[];
  loaded: boolean;
  /** The workspace `leaves` were loaded from; null while switching. */
  workspace: WorkspaceId | null;
  error: string | null;
  /** False when the latest data could not be shown. */
  load: () => Promise<boolean>;
  clearError: () => void;
  addLeave: (draft: LeaveDraft) => Promise<Leave | null>;
  updateLeave: (original: Leave, draft: LeaveDraft) => Promise<boolean>;
  removeLeave: (id: string) => Promise<void>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const clean = (draft: LeaveDraft): LeaveDraft => ({ ...draft, note: draft.note.trim() });

export const useLeaveStore = create<LeaveState>((set, get) => {
  const mutate = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      const result = await work();
      await get().load();
      set({ error: null });
      return result;
    } catch (error) {
      if (error instanceof ChangedElsewhereError) await get().load();
      set({ error: message(error) });
      return null;
    }
  };

  const check = (draft: LeaveDraft) => {
    const problems = validateLeaveDraft(draft);
    if (problems.length > 0) set({ error: problems.join(' ') });
    return problems.length === 0;
  };

  return {
    leaves: [],
    loaded: false,
    workspace: null,
    error: null,

    async load() {
      const id = getActiveWorkspace();
      try {
        const { leaves } = await getRepositoriesFor(id);
        const list = await leaves.list();
        // Ignore the answer if the workspace changed while this was loading.
        if (getActiveWorkspace() !== id) return false;
        set({ leaves: list, loaded: true, workspace: id });
        return true;
      } catch (error) {
        if (getActiveWorkspace() === id) set({ error: message(error) });
        return false;
      }
    },

    clearError: () => set({ error: null }),

    async addLeave(draft) {
      if (!check(draft)) return null;
      return mutate(async () => (await getRepositories()).leaves.create(clean(draft)));
    },

    async updateLeave(original, draft) {
      if (!check(draft)) return false;
      const fields = ({ startDate, endDate, kind, note }: LeaveDraft): LeaveDraft => ({ startDate, endDate, kind, note });
      const current = get().leaves.find((l) => l.id === original.id) ?? original;
      const { merged, conflicts } = mergeEdits(fields(original), fields(clean(draft)), fields(current));
      if (conflicts.length > 0) {
        set({ error: 'This leave changed on another device. Close it and open it again to see the latest version.' });
        return false;
      }
      return (await mutate(async () => (await getRepositories()).leaves.update(original.id, merged))) !== null;
    },

    async removeLeave(id) {
      await mutate(async () => (await getRepositories()).leaves.remove(id));
    },
  };
});

/** Working days and leaves, for marking days off and holding notifications. */
export function useWorkCalendar(): WorkCalendar {
  const leaves = useLeaveStore((s) => s.leaves);
  const workingDays = useSettingsStore((s) => s.workingDays);
  return useMemo(() => ({ workingDays, leaves }), [workingDays, leaves]);
}
