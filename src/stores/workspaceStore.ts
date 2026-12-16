import { create } from 'zustand';
import { getActiveWorkspace, getRepositoriesFor, setActiveWorkspace } from '@/data';
import { todayKey } from '@/domain/time';
import { otherWorkspaces, type WorkspaceId } from '@/domain/workspaces';
import { useLeaveStore } from './leaveStore';
import { useReminderStore } from './reminderStore';
import { useSettingsStore } from './settingsStore';
import { useTaskStore } from './taskStore';
import { useUiStore } from './uiStore';

interface WorkspaceState {
  active: WorkspaceId;
  /** True while a switch reloads the stores. */
  switching: boolean;
  /** Shows another workspace: every store reloads from its data. */
  switchTo: (id: WorkspaceId) => Promise<void>;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  active: getActiveWorkspace(),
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
      for (const other of otherWorkspaces(active)) {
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
