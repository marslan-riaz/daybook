import { useEffect, useState } from 'react';
import { DEFAULT_PLANNING_REMINDER, getPlanningReminder } from '@/platform/background';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import {
  REMINDER_TITLE_MAX,
  REPEAT_KIND_LABEL,
  draftFromReminder,
  emptyReminderDraft,
  normalizeReminderDraft,
  validateReminderDraft,
} from '@/domain/reminders';
import { REMINDER_REPEAT_KINDS, type ReminderDraft, type RepeatKind } from '@/domain/types';
import { useReminderStore } from '@/stores/reminderStore';
import { useUiStore } from '@/stores/uiStore';
import { TypePicker } from './TypePicker';

/**
 * The Add reminder dialog, also used to edit one. Opened from anywhere via
 * `useUiStore().openAddReminder(date)` or `openEditReminder(reminder)`.
 */
export function ReminderFormDialog() {
  const addReminderFor = useUiStore((s) => s.addReminderFor);
  const editing = useUiStore((s) => s.editingReminder);
  const closeAdd = useUiStore((s) => s.closeAddReminder);
  const closeEdit = useUiStore((s) => s.closeEditReminder);
  const addReminder = useReminderStore((s) => s.addReminder);
  const editReminder = useReminderStore((s) => s.editReminder);
  const open = addReminderFor !== null || editing !== null;
  const close = () => {
    closeAdd();
    closeEdit();
  };
  const customTypes = useReminderStore((s) => s.types);

  const [draft, setDraft] = useState<ReminderDraft>(() => emptyReminderDraft());
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setProblems([]);
    if (editing) {
      setDraft(draftFromReminder(editing));
      return;
    }
    if (addReminderFor === null) return;
    // A new reminder starts at the default reminder time from Settings (8:30 AM unless changed).
    const fallback = DEFAULT_PLANNING_REMINDER.reminderTime ?? DEFAULT_PLANNING_REMINDER.time;
    setDraft({ ...emptyReminderDraft(addReminderFor), dueTime: fallback });
    let cancelled = false;
    void getPlanningReminder()
      .then((p) => {
        const time = p.reminderTime ?? p.time;
        if (!cancelled) setDraft((d) => (d.dueTime === fallback ? { ...d, dueTime: time } : d));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [addReminderFor, editing]);

  const change = (patch: Partial<ReminderDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const submit = async () => {
    const found = validateReminderDraft(normalizeReminderDraft(draft), customTypes);
    setProblems(found);
    if (found.length > 0) return;
    setSaving(true);
    const saved = editing ? await editReminder(editing, draft) : await addReminder(draft);
    setSaving(false);
    // Closed meanwhile, or opened again for something else: leave that form alone.
    const ui = useUiStore.getState();
    if (ui.addReminderFor !== addReminderFor || ui.editingReminder !== editing) return;
    if (!saved) {
      setProblems(['The reminder could not be saved. Please try again.']);
      return;
    }
    close();
  };

  const repeats = draft.repeatKind !== 'none';

  const restoreFocus = (event: Event) => {
    const opener = useUiStore.getState().editReminderOpener;
    useUiStore.setState({ editReminderOpener: null });
    if (!opener?.isConnected) return;
    event.preventDefault();
    opener.focus();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        title={editing ? 'Edit reminder' : 'Add reminder'}
        description="The app only reminds you. It never sends anything."
        className="w-[min(560px,94vw)]"
        onCloseAutoFocus={restoreFocus}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field label="What to follow up on">
            <Input
              value={draft.title}
              maxLength={REMINDER_TITLE_MAX}
              autoFocus
              placeholder="e.g. Design review sign-off"
              onChange={(e) => change({ title: e.target.value })}
            />
          </Field>

          <TypePicker value={draft.type} onChange={(type) => change({ type })} />

          <div className="grid grid-cols-2 gap-3">
            <Field label={editing ? 'Next due' : 'First due'}>
              <Input type="date" className="font-mono tabular-nums" value={draft.nextDueDate} onChange={(e) => change({ nextDueDate: e.target.value })} />
            </Field>
            <Field label="Time">
              <Input type="time" className="font-mono tabular-nums" value={draft.dueTime ?? ''} onChange={(e) => change({ dueTime: e.target.value || null })} />
            </Field>
            <Field label="Repeat">
              <select
                value={draft.repeatKind}
                onChange={(e) => {
                  const repeatKind = e.target.value as RepeatKind;
                  // A follow-up usually repeats until a reply comes in.
                  change({ repeatKind, untilReplied: repeatKind !== 'none' ? true : draft.untilReplied });
                }}
                className="h-9 cursor-pointer rounded-[7px] border border-line bg-bg px-2 text-sm text-text hover:border-line-strong"
              >
                {REMINDER_REPEAT_KINDS.map((value) => (
                  <option key={value} value={value}>
                    {REPEAT_KIND_LABEL[value]}
                  </option>
                ))}
              </select>
            </Field>
            {draft.repeatKind === 'interval' ? (
              <Field label="Every how many days">
                <Input
                  type="number"
                  className="font-mono tabular-nums"
                  min={1}
                  max={365}
                  value={draft.repeatInterval}
                  onChange={(e) => change({ repeatInterval: Math.floor(Number(e.target.value)) || 0 })}
                />
              </Field>
            ) : null}
          </div>

          {repeats ? (
            <label className="-mt-1 flex cursor-pointer items-center gap-2.5 text-[14px]">
              <input
                type="checkbox"
                checked={draft.untilReplied}
                onChange={(e) => change({ untilReplied: e.target.checked })}
                className="h-4 w-4 cursor-pointer accent-signal-ink"
              />
              Keep repeating until I mark “Got a reply”
            </label>
          ) : null}

          <Field label="Notes">
            <Textarea rows={2} value={draft.notes} placeholder="Who, what to ask" onChange={(e) => change({ notes: e.target.value })} />
          </Field>

          {problems.length > 0 ? (
            <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
              {problems.join(' ')}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add reminder'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
