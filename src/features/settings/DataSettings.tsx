import { Download, FileText, Upload } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { backupCounts, type BackupFile } from '@/domain/backup';
import { formatDayTime } from '@/domain/time';
import { backUpToFile, exportTasksCsv, pickBackup, restoreBackup } from '@/stores/dataActions';
import { workspaceInfo } from '@/domain/workspaces';
import { useAccountStore } from '@/stores/accountStore';
import { isHosted } from '@/platform/runtime';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { SettingRow, SettingsGroup } from './SettingRow';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Backup (JSON), restore, and CSV export of tasks. */
export function DataSettings() {
  const workspaceLabel = workspaceInfo(useWorkspaceStore((s) => s.active)).label;
  // Hosted, a restore replaces the space for everyone in it: the database allows only the owner.
  const canRestore = useAccountStore((s) => !isHosted || s.account?.isOwner === true);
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
    <SettingsGroup
      id="settings-data"
      title="Backup and export"
      description={`Covers the ${workspaceLabel} workspace only: its tasks, reminders, notes and settings. Attached images are not included.`}
      after={
        <>
          {pending && counts ? (
            <div role="alertdialog" aria-label="Confirm restore" className="flex flex-col gap-2 rounded-[8px] bg-urg-bg px-4 py-3 text-[13px]">
              <span className="font-medium text-urg">Replace all current data with this backup?</span>
              <span className="text-text">
                {pending.exportedAt ? (
                  <>
                    Made <span className="font-mono tabular-nums">{formatDayTime(new Date(pending.exportedAt))}</span>.{' '}
                  </>
                ) : (
                  ''
                )}
                Contains <span className="font-mono tabular-nums">{counts.tasks}</span> tasks,{' '}
                <span className="font-mono tabular-nums">{counts.reminders}</span> reminders and{' '}
                <span className="font-mono tabular-nums">{counts.notes}</span> notes. A copy of your current data is saved first.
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
              className={note.error ? 'm-0 rounded-[8px] bg-urg-bg px-3 py-2 text-[13px] text-urg' : 'm-0 text-[13px] break-all text-muted'}
            >
              {note.text}
            </p>
          ) : null}
        </>
      }
    >
      <SettingRow title="Back up" description="Save everything to a JSON file.">
        <Button size="sm" disabled={busy} onClick={() => void run(backUpToFile)}>
          <Download size={14} aria-hidden="true" />
          Back up (JSON)
        </Button>
      </SettingRow>
      {canRestore ? (
        <SettingRow title="Restore" description="Replace current data with a backup. You confirm before anything changes.">
          <Button size="sm" disabled={busy} onClick={() => void choose()}>
            <Upload size={14} aria-hidden="true" />
            Restore from backup…
          </Button>
        </SettingRow>
      ) : null}
      <SettingRow
        title="Export tasks"
        description="All tasks as a CSV file. For a dated Excel report with hours totals, use Export to Excel on the Calendar."
      >
        <Button size="sm" disabled={busy} onClick={() => void run(exportTasksCsv)}>
          <FileText size={14} aria-hidden="true" />
          Export tasks (CSV)
        </Button>
      </SettingRow>
    </SettingsGroup>
  );
}
