import { create } from 'zustand';
import { getActiveWorkspace, getRepositories } from '@/data';
import { ChangedElsewhereError, mergeEdits } from '@/domain/merge';
import { markSentPatch, normalizeReminderDraft, validateReminderDraft, validateTypeName } from '@/domain/reminders';
import type { CustomReminderType, DateKey, LocalDateTime, Reminder, ReminderDraft, ReminderPatch } from '@/domain/types';

interface ReminderState {
  /** Every reminder that is not deleted. Screens filter what they need. */
  reminders: Reminder[];
  /** Types the user created, besides the built-in ones. */
  types: CustomReminderType[];
  loaded: boolean;
  error: string | null;
  /** Bumped after every change so other views know to reload. */
  version: number;

  /** False when the latest data could not be shown. */
  load: () => Promise<boolean>;
  clearError: () => void;
  addReminder: (draft: ReminderDraft) => Promise<Reminder | null>;
  /** Adds several at once; all are validated before any is saved. Returns how many were added. */
  addReminders: (drafts: ReminderDraft[]) => Promise<number>;
  updateReminder: (id: string, patch: ReminderPatch) => Promise<boolean>;
  markSent: (reminder: Reminder) => Promise<void>;
  gotReply: (reminder: Reminder) => Promise<void>;
  removeReminder: (id: string) => Promise<void>;
  /** Saves the edit dialog's fields; the snooze is cleared because the timing may have changed. */
  editReminder: (original: Reminder, draft: ReminderDraft) => Promise<boolean>;
  snooze: (reminder: Reminder, until: LocalDateTime) => Promise<void>;
  /** Moves the next due date (and optionally time); clears any snooze. */
  reschedule: (reminder: Reminder, date: DateKey, time: string | null) => Promise<boolean>;
  pause: (reminder: Reminder) => Promise<void>;
  resume: (reminder: Reminder) => Promise<void>;
  /** Brings a finished (replied or done) reminder back as active. */
  reactivate: (reminder: Reminder, date: DateKey) => Promise<void>;
  /** Creates a custom type. Returns it, or null with `error` set (e.g. the name is taken). */
  addType: (name: string) => Promise<CustomReminderType | null>;
  renameType: (id: string, name: string) => Promise<boolean>;
  /** Deletes a custom type; reminders that used it become "Other". */
  removeType: (id: string) => Promise<void>;
}

const reminderDraftOf = (r: Reminder): ReminderDraft => ({
  title: r.title,
  type: r.type,
  notes: r.notes,
  nextDueDate: r.nextDueDate,
  dueTime: r.dueTime,
  repeatKind: r.repeatKind,
  repeatInterval: r.repeatInterval,
  untilReplied: r.untilReplied,
});

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useReminderStore = create<ReminderState>((set, get) => {
  let latestLoad = 0;
  const mutate = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      const result = await work();
      await get().load();
      set((s) => ({ version: s.version + 1, error: null }));
      return result;
    } catch (error) {
      if (error instanceof ChangedElsewhereError) await get().load();
      set({ error: message(error) });
      return null;
    }
  };

  const prepare = (drafts: ReminderDraft[]): ReminderDraft[] | null => {
    const clean = drafts.map(normalizeReminderDraft);
    for (const draft of clean) {
      const problems = validateReminderDraft(draft, get().types);
      if (problems.length > 0) {
        set({ error: draft.title ? `"${draft.title}": ${problems.join(' ')}` : problems.join(' ') });
        return null;
      }
    }
    return clean;
  };

  return {
    reminders: [],
    types: [],
    loaded: false,
    error: null,
    version: 0,

    async load() {
      const request = ++latestLoad;
      const workspace = getActiveWorkspace();
      // Drop an answer that arrives after a newer load or a workspace switch.
      const current = () => request === latestLoad && getActiveWorkspace() === workspace;
      try {
        const { reminders, reminderTypes } = await getRepositories();
        const [list, types] = await Promise.all([reminders.list(), reminderTypes.list()]);
        if (!current()) return false;
        set({ reminders: list, types, loaded: true });
        return true;
      } catch (error) {
        if (current()) set({ error: message(error) });
        return false;
      }
    },

    clearError: () => set({ error: null }),

    async addReminder(draft) {
      const clean = prepare([draft]);
      if (!clean) return null;
      return mutate(async () => (await getRepositories()).reminders.create(clean[0]));
    },

    async addReminders(drafts) {
      const clean = prepare(drafts);
      if (!clean) return 0;
      let added = 0;
      const done = await mutate(async () => {
        const { reminders } = await getRepositories();
        for (const draft of clean) {
          await reminders.create(draft);
          added += 1;
        }
        return true;
      });
      // Stopped part-way: show what did get in, so it is not imported twice.
      if (!done && added > 0) {
        const problem = get().error;
        await get().load();
        set((s) => ({ version: s.version + 1, error: `${added} of ${clean.length} reminders were added. ${problem}` }));
      }
      return added;
    },

    async updateReminder(id, patch) {
      const result = await mutate(async () => (await getRepositories()).reminders.update(id, patch));
      return result !== null;
    },

    async markSent(reminder) {
      await get().updateReminder(reminder.id, markSentPatch(reminder));
    },

    async gotReply(reminder) {
      await get().updateReminder(reminder.id, { status: 'replied', snoozedUntil: null });
    },

    async editReminder(original, draft) {
      const clean = prepare([draft]);
      if (!clean) return false;
      // The dialog may have been open while another device changed the reminder: keep those changes.
      const current = get().reminders.find((r) => r.id === original.id) ?? original;
      const { merged, conflicts } = mergeEdits(reminderDraftOf(original), clean[0], reminderDraftOf(current));
      if (conflicts.length > 0) {
        set({ error: 'This reminder changed on another device. Close it and open it again to see the latest version.' });
        return false;
      }
      return get().updateReminder(original.id, { ...merged, snoozedUntil: null });
    },

    async snooze(reminder, until) {
      await get().updateReminder(reminder.id, { snoozedUntil: until });
    },

    async reschedule(reminder, date, time) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (time !== null && !/^\d{2}:\d{2}$/.test(time))) {
        set({ error: 'Pick a valid date and time.' });
        return false;
      }
      return get().updateReminder(reminder.id, { nextDueDate: date, dueTime: time, snoozedUntil: null });
    },

    async pause(reminder) {
      await get().updateReminder(reminder.id, { status: 'paused', snoozedUntil: null });
    },

    async resume(reminder) {
      await get().updateReminder(reminder.id, { status: 'active' });
    },

    async reactivate(reminder, date) {
      await get().updateReminder(reminder.id, { status: 'active', nextDueDate: date, snoozedUntil: null });
    },

    async addType(name) {
      const problems = validateTypeName(name, get().types);
      if (problems.length > 0) {
        set({ error: problems.join(' ') });
        return null;
      }
      return mutate(async () => (await getRepositories()).reminderTypes.create(name.trim()));
    },

    async renameType(id, name) {
      const problems = validateTypeName(name, get().types, id);
      if (problems.length > 0) {
        set({ error: problems.join(' ') });
        return false;
      }
      const result = await mutate(async () => (await getRepositories()).reminderTypes.rename(id, name.trim()));
      return result !== null;
    },

    async removeType(id) {
      const affected = get().reminders.filter((r) => r.type === id);
      await mutate(async () => {
        const repos = await getRepositories();
        for (const reminder of affected) {
          await repos.reminders.update(reminder.id, { type: 'other' });
        }
        await repos.reminderTypes.remove(id);
      });
    },

    async removeReminder(id) {
      await mutate(async () => (await getRepositories()).reminders.remove(id));
    },
  };
});
