import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { formatDate } from '@/domain/time';
import {
  LEAVE_KINDS,
  LEAVE_KIND_LABEL,
  emptyLeaveDraft,
  leaveLength,
  leaveWorkingDays,
  validateLeaveDraft,
  type LeaveDraft,
} from '@/domain/workCalendar';
import { useLeaveStore } from '@/stores/leaveStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';

/** Add or edit a leave. Opened via `useUiStore().openLeaveDialog(...)`. */
export function LeaveDialog() {
  const target = useUiStore((s) => s.leaveDialog);
  const close = useUiStore((s) => s.closeLeaveDialog);
  const { addLeave, updateLeave } = useLeaveStore();
  const workingDays = useSettingsStore((s) => s.workingDays);
  const quiet = useSettingsStore((s) => s.quietOnDaysOff);
  const editing = target && 'leave' in target ? target.leave : null;
  const [draft, setDraft] = useState<LeaveDraft>(() => emptyLeaveDraft(''));
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    if ('leave' in target) {
      const { startDate, endDate, kind, note } = target.leave;
      setDraft({ startDate, endDate, kind, note });
    } else {
      setDraft(emptyLeaveDraft(target.date));
    }
    setProblems([]);
  }, [target]);

  const change = (patch: Partial<LeaveDraft>) =>
    setDraft((d) => {
      const next = { ...d, ...patch };
      // Moving the first day past the last one drags the last day along.
      if (patch.startDate && next.endDate < patch.startDate) next.endDate = patch.startDate;
      return next;
    });

  const submit = async () => {
    const found = validateLeaveDraft(draft);
    setProblems(found);
    if (found.length > 0) return;
    setSaving(true);
    const ok = editing ? await updateLeave(editing, draft) : (await addLeave(draft)) !== null;
    setSaving(false);
    if (useUiStore.getState().leaveDialog !== target) return;
    if (ok) close();
    else setProblems(['The leave could not be saved. Please try again.']);
  };

  const valid = validateLeaveDraft(draft).length === 0;
  const days = valid ? leaveLength(draft) : 0;
  const working = valid ? leaveWorkingDays(draft, workingDays) : 0;

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        title={editing ? 'Edit leave' : 'Add leave'}
        description={quiet ? 'Notifications pause on these days. Reminders due then alert on your next working day.' : undefined}
        className="w-[min(520px,94vw)]"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-muted" id="leave-kind">
              Type
            </span>
            <div role="radiogroup" aria-labelledby="leave-kind" className="flex flex-wrap gap-1.5">
              {LEAVE_KINDS.map((kind) => (
                <Button
                  key={kind}
                  size="sm"
                  role="radio"
                  aria-checked={draft.kind === kind}
                  variant={draft.kind === kind ? 'selected' : 'default'}
                  onClick={() => change({ kind })}
                >
                  {LEAVE_KIND_LABEL[kind]}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="First day">
              <Input type="date" autoFocus className="font-mono tabular-nums" value={draft.startDate} onChange={(e) => change({ startDate: e.target.value })} />
            </Field>
            <Field label="Last day">
              <Input type="date" min={draft.startDate} className="font-mono tabular-nums" value={draft.endDate} onChange={(e) => change({ endDate: e.target.value })} />
            </Field>
          </div>

          <Field label="Note (optional)">
            <Input value={draft.note} maxLength={200} placeholder="e.g. Family trip" onChange={(e) => change({ note: e.target.value })} />
          </Field>

          {valid ? (
            <p className="m-0 border-y border-line py-2.5 font-mono text-[13px] text-muted tabular-nums">
              {formatDate(draft.startDate)}
              {draft.endDate !== draft.startDate ? ` – ${formatDate(draft.endDate)}` : ''} · {days} {days === 1 ? 'day' : 'days'}
              {working !== days ? `, ${working} working ${working === 1 ? 'day' : 'days'}` : ''}
            </p>
          ) : null}

          {problems.length > 0 ? (
            <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
              {problems.join(' ')}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add leave'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
