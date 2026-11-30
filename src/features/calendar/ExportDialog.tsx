import { FileSpreadsheet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { getRepositories } from '@/data';
import {
  RANGE_PRESET_LABEL,
  presetRange,
  reminderTable,
  taskTable,
  type RangePreset,
  type TaskExportOptions,
} from '@/domain/exportTable';
import { formatDate, formatMinutes, todayKey } from '@/domain/time';
import type { Task } from '@/domain/types';
import { saveFile } from '@/platform/files';
import { useReminderStore } from '@/stores/reminderStore';

const PRESETS: RangePreset[] = ['thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Include = Omit<TaskExportOptions, 'from' | 'to'>;

const INCLUDE_LABEL: Record<keyof Include, string> = {
  pending: 'Pending tasks',
  completed: 'Completed tasks',
  description: 'Description',
  notes: 'Notes',
  reminders: 'Reminders (second sheet)',
};

/** Export to Excel: a date range (presets or custom), what to include, one row per task with an hours total. */
export function ExportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const reminders = useReminderStore((s) => s.reminders);
  const types = useReminderStore((s) => s.types);
  const [preset, setPreset] = useState<RangePreset | 'custom'>('thisWeek');
  const [range, setRange] = useState(() => presetRange('thisWeek', todayKey()));
  const [include, setInclude] = useState<Include>({
    pending: true,
    completed: true,
    description: false,
    notes: false,
    reminders: false,
  });
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const validRange = /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to;

  useEffect(() => {
    if (!open || !validRange) return;
    let cancelled = false;
    setTasks(null);
    getRepositories()
      .then((repos) => repos.tasks.listInRange(range.from, range.to))
      .then((list) => !cancelled && setTasks(list))
      .catch((e) => !cancelled && setMessage({ text: e instanceof Error ? e.message : String(e), error: true }));
    return () => {
      cancelled = true;
    };
  }, [open, range.from, range.to, validRange]);

  useEffect(() => {
    if (open) setMessage(null);
  }, [open]);

  const table = useMemo(() => (tasks ? taskTable(tasks, { ...range, ...include }) : null), [tasks, range, include]);

  const choosePreset = (value: RangePreset) => {
    setPreset(value);
    setRange(presetRange(value, todayKey()));
  };

  const run = async () => {
    if (!table) return;
    setBusy(true);
    setMessage(null);
    try {
      const tables = [table];
      if (include.reminders) tables.push(reminderTable(reminders, range, types));
      // The spreadsheet writer is loaded only when an export runs.
      const { tablesToXlsx } = await import('./xlsx');
      const bytes = await tablesToXlsx(tables);
      const saved = await saveFile(`Daybook ${range.from} to ${range.to}.xlsx`, bytes, {
        name: 'Excel workbook',
        extensions: ['xlsx'],
        mime: XLSX_MIME,
      });
      if (saved) setMessage({ text: `Saved: ${saved}`, error: false });
    } catch (e) {
      setMessage({ text: `Could not export: ${e instanceof Error ? e.message : String(e)}`, error: true });
    } finally {
      setBusy(false);
    }
  };

  const totals = table?.totals;
  const rowCount = table?.rows.length ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Export to Excel"
        description="One row per task, with estimated and actual hours and a total."
        className="w-[min(580px,94vw)]"
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Period">
            {PRESETS.map((value) => (
              <Button
                key={value}
                size="sm"
                role="radio"
                aria-checked={preset === value}
                variant={preset === value ? 'selected' : 'default'}
                onClick={() => choosePreset(value)}
              >
                {RANGE_PRESET_LABEL[value]}
              </Button>
            ))}
            <Button
              size="sm"
              role="radio"
              aria-checked={preset === 'custom'}
              variant={preset === 'custom' ? 'selected' : 'default'}
              onClick={() => setPreset('custom')}
            >
              Custom
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <Input
                type="date"
                value={range.from}
                onChange={(e) => {
                  setPreset('custom');
                  setRange((r) => ({ ...r, from: e.target.value }));
                }}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={range.to}
                onChange={(e) => {
                  setPreset('custom');
                  setRange((r) => ({ ...r, to: e.target.value }));
                }}
              />
            </Field>
          </div>
          {!validRange ? <span className="text-xs text-urg">Pick a start date on or before the end date.</span> : null}

          <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
            <legend className="mb-1 text-xs font-medium text-muted">Include</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(INCLUDE_LABEL) as (keyof Include)[]).map((key) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={include[key]}
                    onChange={(e) => setInclude((i) => ({ ...i, [key]: e.target.checked }))}
                  />
                  {INCLUDE_LABEL[key]}
                </label>
              ))}
            </div>
          </fieldset>

          <p className="m-0 rounded-lg bg-soft px-3 py-2 text-[13px] text-atext">
            {!validRange
              ? '—'
              : tasks === null
                ? 'Counting…'
                : `${formatDate(range.from)} – ${formatDate(range.to)}: ${rowCount} ${rowCount === 1 ? 'task' : 'tasks'}` +
                  (totals
                    ? ` · ${formatMinutes(Number(totals[6]) * 60)} estimated · ${formatMinutes(Number(totals[7]) * 60)} actual`
                    : '')}
          </p>

          {message ? (
            <p
              role={message.error ? 'alert' : 'status'}
              className={message.error ? 'm-0 rounded-lg bg-urg-bg px-3 py-2 text-[13px] text-urg' : 'm-0 text-[13px] break-all text-muted'}
            >
              {message.text}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>Close</Button>
            <Button
              variant="primary"
              disabled={busy || !validRange || tasks === null || (!include.pending && !include.completed)}
              onClick={() => void run()}
            >
              <FileSpreadsheet size={15} aria-hidden="true" />
              {busy ? 'Exporting…' : 'Export .xlsx'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
