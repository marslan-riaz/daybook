import { create } from 'zustand';
import { todayKey, weekStartOf } from '@/domain/time';
import type { DateKey, Reminder } from '@/domain/types';
import type { Leave } from '@/domain/workCalendar';

export type Route =
  | 'overview'
  | 'dashboard'
  | 'daily'
  | 'weekly'
  | 'import'
  | 'calendar'
  | 'reminders'
  | 'completed'
  | 'settings';

/** What the Add task dialog pre-fills. `date: null` adds to the week's Unscheduled column. */
export interface AddTaskTarget {
  date: DateKey | null;
  weekStart: DateKey;
}

interface UiState {
  route: Route;
  /** Non-null while the Add task dialog is open. */
  addTaskFor: AddTaskTarget | null;
  /** Non-null while the Add reminder dialog is open; holds the due date to pre-fill. */
  addReminderFor: DateKey | null;
  /** Non-null while the reminder dialog is editing this reminder. */
  editingReminder: Reminder | null;
  /** The control to give focus back to when that dialog closes, if it asked for that. */
  editReminderOpener: HTMLElement | null;
  /** A reminder to scroll to and highlight on the Reminders screen (from a notification). */
  focusReminderId: string | null;
  /** The Add/Edit leave dialog: a start date for a new leave, or the leave being edited. */
  leaveDialog: { date: DateKey } | { leave: Leave } | null;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  navigate: (route: Route) => void;
  /** `date: null` adds an unscheduled task to `weekStart` (defaults to this week). */
  openAddTask: (date: DateKey | null, weekStart?: DateKey) => void;
  closeAddTask: () => void;
  openAddReminder: (date: DateKey) => void;
  closeAddReminder: () => void;
  openEditReminder: (reminder: Reminder, opener?: HTMLElement) => void;
  closeEditReminder: () => void;
  focusReminder: (id: string | null) => void;
  openLeaveDialog: (target: { date: DateKey } | { leave: Leave }) => void;
  closeLeaveDialog: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  route: 'dashboard',
  addTaskFor: null,
  addReminderFor: null,
  editingReminder: null,
  editReminderOpener: null,
  focusReminderId: null,
  leaveDialog: null,
  searchOpen: false,
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  navigate: (route) => set({ route }),
  openAddTask: (date, weekStart) =>
    set({ addTaskFor: { date, weekStart: date ? weekStartOf(date) : (weekStart ?? weekStartOf(todayKey())) } }),
  closeAddTask: () => set({ addTaskFor: null }),
  openAddReminder: (date) => set({ addReminderFor: date }),
  closeAddReminder: () => set({ addReminderFor: null }),
  openEditReminder: (reminder, opener) => set({ editingReminder: reminder, editReminderOpener: opener ?? null }),
  closeEditReminder: () => set({ editingReminder: null }),
  focusReminder: (id) => set({ focusReminderId: id }),
  openLeaveDialog: (target) => set({ leaveDialog: target }),
  closeLeaveDialog: () => set({ leaveDialog: null }),
}));
