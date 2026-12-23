import { create } from 'zustand';
import { availableWorkspaces, getActiveWorkspace, getRepositoriesFor, setActiveWorkspace, setHostedWorkspaces } from '@/data';
import { todayKey } from '@/domain/time';
import type { WorkspaceId, WorkspaceInfo } from '@/domain/workspaces';
import { useLeaveStore } from './leaveStore';
import { useReminderStore } from './reminderStore';
import { useSettingsStore } from './settingsStore';
import { useTaskStore } from './taskStore';
import { useUiStore } from './uiStore';

interface WorkspaceState {
  active: WorkspaceId;
  /** The workspaces that can be opened: all on the Mac, the granted ones in the hosted app. */
  available: readonly WorkspaceInfo[];
  /** True while a switch reloads the stores. */
  switching: boolean;
  /** Shows another workspace: every store reloads from its data. */
  switchTo: (id: WorkspaceId) => Promise<void>;
  /** Hosted app: the owner granted or revoked a space. Leaves a space that is no longer open to this account. */
  setAvailable: (ids: WorkspaceId[]) => Promise<void>;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  active: getActiveWorkspace(),
  available: availableWorkspaces(),
  switching: false,

  async switchTo(id) {
    if (id === get().active || get().switching) return;
    set({ switching: true });
    setActiveWorkspace(id);
    useUiStore.setState({ addTaskFor: null, addReminderFor: null, editingReminder: null, focusReminderId: null, leaveDialog: null });
    useTaskStore.setState({ selectedTaskId: null, selectedDate: todayKey(), tasks: [], overdue: [], error: null });
    useReminderStore.setState({ reminders: [], types: [], loaded: false, error: null });
    // Untag before clearing, so nothing places repeating tasks with an empty leave list meanwhile.
    useLeaveStore.setState({ workspace: null, leaves: [], loaded: false, error: null });
    try {
      // Settings first: repeating tasks are placed with this workspace's working days.
      await Promise.all([useSettingsStore.getState().load(), useLeaveStore.getState().load()]);
      await Promise.all([useTaskStore.getState().refresh(), useReminderStore.getState().load()]);
    } finally {
      useTaskStore.setState((s) => ({ version: s.version + 1 }));
      useReminderStore.setState((s) => ({ version: s.version + 1 }));
      set({ active: id, switching: false });
    }
  },

  async setAvailable(ids) {
    setHostedWorkspaces(ids);
    set({ available: availableWorkspaces() });
    if (!ids.includes(get().active) && ids[0]) await get().switchTo(ids[0]);
    else useTaskStore.setState((s) => ({ version: s.version + 1 }));
  },
}));

/**
 * Opens a reminder from a notification. Reminders of the workspace not shown also notify,
 * so switch to the workspace that holds it first.
 */
export async function revealReminder(reminderId: string): Promise<void> {
  const active = useWorkspaceStore.getState().active;
  const here = useReminderStore.getState().reminders.some((r) => r.id === reminderId);
  if (!here) {
    try {
      for (const { id: other } of useWorkspaceStore.getState().available.filter((w) => w.id !== active)) {
        const theirs = await (await getRepositoriesFor(other)).reminders.list();
        if (theirs.some((r) => r.id === reminderId)) {
          await useWorkspaceStore.getState().switchTo(other);
          break;
        }
      }
    } catch (error) {
      console.error('Could not look up the reminder', error);
    }
  }
  useUiStore.getState().focusReminder(reminderId);
  useUiStore.getState().navigate('reminders');
}

/** The other workspaces a task can be moved to. */
export function useOtherWorkspaces(): WorkspaceInfo[] {
  const { active, available } = useWorkspaceStore();
  return available.filter((w) => w.id !== active);
}
