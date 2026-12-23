import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { formatStartTime } from '@/domain/time';
import { useSettingsStore } from '@/stores/settingsStore';
import {
  backgroundAvailable,
  DEFAULT_PLANNING_REMINDER,
  getLaunchAtLogin,
  getPlanningReminder,
  sendTestNotification,
  setLaunchAtLogin,
  setPlanningReminder,
  type PlanningReminder,
} from '@/platform/background';
import { SettingRow, SettingsGroup, Toggle } from './SettingRow';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Planning reminder, test notification and launch at login (desktop only). */
export function BackgroundSettings() {
  const quietOnDaysOff = useSettingsStore((st) => st.quietOnDaysOff);
  const [planning, setPlanning] = useState<PlanningReminder>(DEFAULT_PLANNING_REMINDER);
  const [launch, setLaunch] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    if (!backgroundAvailable) return;
    void Promise.all([getPlanningReminder(), getLaunchAtLogin()])
      .then(([p, l]) => {
        setPlanning(p);
        setLaunch(l);
      })
      .catch((error) => setNote({ text: `Could not read these settings: ${message(error)}`, error: true }));
  }, []);

  const savePlanning = async (next: PlanningReminder) => {
    setPlanning(next);
    try {
      await setPlanningReminder(next);
      setNote(null);
    } catch (error) {
      setNote({ text: message(error), error: true });
    }
  };

  const toggleLaunch = async (enabled: boolean) => {
    try {
      await setLaunchAtLogin(enabled);
      setLaunch(enabled);
      setNote(null);
    } catch (error) {
      setNote({ text: `Could not change launch at startup: ${message(error)}`, error: true });
    }
  };

  const test = async () => {
    try {
      await sendTestNotification();
      setNote({
        text: 'Sent. If nothing appeared, allow notifications for Nudge in System Settings → Notifications.',
        error: false,
      });
    } catch (error) {
      setNote({ text: message(error), error: true });
    }
  };

  // No switches here in a browser: none of them could do anything.
  if (!backgroundAvailable) {
    return (
      <SettingsGroup id="settings-background" title="Notifications and startup">
        <SettingRow description="The daily planning notification, reminder alerts while the app is closed, and launch at startup work only in the Mac app. Here, due reminders and overdue tasks show as counts in the menu and on the Dashboard whenever Nudge is open." />
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup
      id="settings-background"
      title="Notifications and startup"
      after={
        note ? (
          <p role={note.error ? 'alert' : 'status'} className={note.error ? 'm-0 rounded-[8px] bg-urg-bg px-3 py-2 text-[13px] text-urg' : 'm-0 text-[13px] text-muted'}>
            {note.text}
          </p>
        ) : undefined
      }
    >
      <SettingRow
        title="Daily planning reminder"
        description={
          <>
            {planning.enabled ? `A notification at ${formatStartTime(planning.time)} ${quietOnDaysOff ? 'on working days' : 'every day'}.` : 'Off.'} Click it to open
            Daily Tasks.
          </>
        }
      >
        <Input
          type="time"
          aria-label="Reminder time"
          className="w-[130px] font-mono tabular-nums"
          value={planning.time}
          disabled={!planning.enabled}
          onChange={(e) => e.target.value && void savePlanning({ ...planning, time: e.target.value })}
        />
        <Toggle
          label="Daily planning reminder"
          checked={planning.enabled}
          onChange={(enabled) => void savePlanning({ ...planning, enabled })}
        />
      </SettingRow>

      <SettingRow
        title="Reminder alerts"
        description={
          planning.remindersEnabled
            ? `A notification when a reminder is due. Reminders without a time alert at ${formatStartTime(planning.reminderTime ?? planning.time)}.`
            : 'Off. Reminders still show in the app.'
        }
      >
        <Input
          type="time"
          aria-label="Default reminder time"
          className="w-[130px] font-mono tabular-nums"
          value={planning.reminderTime ?? planning.time}
          disabled={!planning.remindersEnabled}
          onChange={(e) => e.target.value && void savePlanning({ ...planning, reminderTime: e.target.value })}
        />
        <Toggle
          label="Reminder alerts"
          checked={planning.remindersEnabled}
          onChange={(remindersEnabled) => void savePlanning({ ...planning, remindersEnabled })}
        />
      </SettingRow>

      <SettingRow title="Launch at startup" description="Nudge starts in the menu bar when you log in, so reminders still arrive.">
        <Toggle label="Launch at startup" checked={launch} onChange={(enabled) => void toggleLaunch(enabled)} />
      </SettingRow>

      <SettingRow description="Closing the window keeps Nudge running in the menu bar. Use Quit Nudge in its menu (or ⌘Q) to stop it.">
        <Button size="sm" onClick={() => void test()}>
          Send a test notification
        </Button>
      </SettingRow>
    </SettingsGroup>
  );
}
