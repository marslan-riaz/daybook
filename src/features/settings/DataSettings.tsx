import { Download, FileText, Upload } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { backupCounts, type BackupFile } from '@/domain/backup';
import { formatDayTime } from '@/domain/time';
import { backUpToFile, exportTasksCsv, pickBackup, restoreBackup } from '@/stores/dataActions';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Backup (JSON), restore, and CSV export of tasks. */
export function DataSettings() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await work();
      if (result) setNote({ text: result, error: false });
    } catch (error) {
      setNote({ text: message(error), error: true });
    } finally {
      setBusy(false);
    }
  };

  const choose = () =>
    run(async () => {
      setPending(await pickBackup());
      return null;
    });

  const counts = pending ? backupCounts(pending.data) : null;

  return (
    <section className="flex max-w-xl flex-col gap-4 rounded-[14px] border border-line bg-panel p-6 shadow-card">
      <div className="flex flex-col">
        <h2 className="m-0 font-display text-base font-semibold">Backup and export</h2>
        <span className="text-xs text-muted">
          A backup is one JSON file with all tasks, reminders, notes and settings. Attached images are not included.
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(backUpToFile)}>
          <Download size={14} aria-hidden="true" />
          Back up (JSON)
        </Button>
        <Button disabled={busy} onClick={() => void choose()}>
          <Upload size={14} aria-hidden="true" />
          Restore from backup…
        </Button>
        <Button disabled={busy} onClick={() => void run(exportTasksCsv)}>
          <FileText size={14} aria-hidden="true" />
          Export tasks (CSV)
        </Button>
      </div>
      <span className="text-xs text-muted">For a dated Excel report with hours totals, use Export to Excel on the Calendar.</span>

      {pending && counts ? (
        <div role="alertdialog" aria-label="Confirm restore" className="flex flex-col gap-2 rounded-[10px] border border-urg bg-urg-bg px-3.5 py-3 text-[13px]">
          <span className="font-medium text-urg">Replace all current data with this backup?</span>
          <span className="text-text">
            {pending.exportedAt ? `Made ${formatDayTime(new Date(pending.exportedAt))}. ` : ''}
            Contains {counts.tasks} tasks, {counts.reminders} reminders and {counts.notes} notes. A copy of your current
            data is saved first.
          </span>
          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await restoreBackup(pending);
                  setPending(null);
                  return result;
                })
              }
            >
              Replace and restore
            </Button>
          </div>
        </div>
      ) : null}

      {note ? (
        <p
          role={note.error ? 'alert' : 'status'}
          className={note.error ? 'm-0 rounded-lg bg-urg-bg px-3 py-2 text-[13px] text-urg' : 'm-0 text-[13px] break-all text-muted'}
        >
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
