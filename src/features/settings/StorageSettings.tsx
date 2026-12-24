import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cloudSettings } from '@/platform/cloudSettings';
import { isMacCloud, isTauri, type StorageMode } from '@/platform/runtime';
import { switchStorageMode } from '@/platform/storageMode';
import { SettingRow, SettingsGroup } from './SettingRow';

/** The explicit switch between this Mac's own tasks and the cloud, with a confirmation. Mac only. */
export function StorageSwitch({ to }: { to: StorageMode }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = to === 'cloud' ? 'Use the cloud…' : 'Use this Mac only…';

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await switchStorageMode(to);
    } catch (e) {
      setError(`Nothing was changed. ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };

  if (!asking) {
    return (
      <Button size="sm" onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <div role="alertdialog" aria-label={label.replace('…', '')} className="flex max-w-[52ch] flex-col gap-3 rounded-[8px] border border-line bg-panel px-4 py-3 text-[13px]">
      <span>
        {to === 'cloud'
          ? 'Nudge restarts and asks you to sign in. The tasks on this Mac stay here, unchanged, and are not uploaded. While you use the cloud they are not shown and their reminders do not notify you.'
          : 'Nudge restarts with the tasks kept on this Mac. Your cloud tasks stay in the cloud and are not copied here. Cloud reminders stop notifying you on this Mac.'}
      </span>
      {error ? (
        <span role="alert" className="text-urg">
          {error}
        </span>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button size="sm" disabled={busy} onClick={() => setAsking(false)}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void go()}>
          {busy ? 'Restarting…' : 'Restart Nudge'}
        </Button>
      </div>
    </div>
  );
}

/** Where the Mac app keeps its data. Not shown in a browser, which has only the cloud. */
export function StorageSettings() {
  if (!isTauri) return null;
  const available = isMacCloud || cloudSettings() !== null;
  return (
    <SettingsGroup id="settings-storage" title="Where your tasks are kept">
      <SettingRow
        title={isMacCloud ? 'In the cloud' : 'On this Mac only'}
        description={
          isMacCloud
            ? 'You see the same tasks as in the web app. The tasks kept on this Mac are separate and unchanged.'
            : available
              ? 'Nothing leaves this Mac. With a cloud account you can use the same tasks here and in the web app instead.'
              : 'Nothing leaves this Mac. This copy of Nudge was built without cloud settings.'
        }
      >
        {available ? <StorageSwitch to={isMacCloud ? 'local' : 'cloud'} /> : null}
      </SettingRow>
    </SettingsGroup>
  );
}
