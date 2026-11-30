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

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={
        checked
          ? 'relative h-6 w-10 shrink-0 cursor-pointer rounded-full border-0 bg-accent transition-colors'
          : 'relative h-6 w-10 shrink-0 cursor-pointer rounded-full border-0 bg-line transition-colors'
      }
    >
      <span
        className={
          checked
            ? 'absolute top-0.5 left-0.5 h-5 w-5 translate-x-4 rounded-full bg-on-accent shadow-card transition-transform'
            : 'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-panel shadow-card transition-transform'
        }
      />
    </button>
  );
}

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
        text: 'Sent. If nothing appeared, allow notifications for Daybook in System Settings → Notifications.',
        error: false,
      });
    } catch (error) {
      setNote({ text: message(error), error: true });
    }
  };

  return (
    <section className="flex max-w-xl flex-col gap-5 rounded-[14px] border border-line bg-panel p-6 shadow-card">
      <div className="flex flex-col">
        <h2 className="m-0 font-display text-base font-semibold">Notifications and startup</h2>
        {!backgroundAvailable ? (
          <span className="text-xs text-muted">These work in the desktop app only.</span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <span className="font-medium">Daily planning reminder</span>
          <span className="text-xs text-muted">
            {planning.enabled ? `A notification at ${formatStartTime(planning.time)} ${quietOnDaysOff ? 'on working days' : 'every day'}.` : 'Off.'} Click it to open
            Daily Tasks.
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Input
            type="time"
            aria-label="Reminder time"
            className="w-[130px]"
            value={planning.time}
            disabled={!backgroundAvailable || !planning.enabled}
            onChange={(e) => e.target.value && void savePlanning({ ...planning, time: e.target.value })}
          />
          <Toggle
            label="Daily planning reminder"
            checked={planning.enabled}
            onChange={(enabled) => backgroundAvailable && void savePlanning({ ...planning, enabled })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <span className="font-medium">Reminder alerts</span>
          <span className="text-xs text-muted">
            {planning.remindersEnabled
              ? `A notification when a reminder is due. Reminders without a time alert at ${formatStartTime(planning.reminderTime ?? planning.time)}.`
              : 'Off. Reminders still show in the app.'}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Input
            type="time"
            aria-label="Default reminder time"
            className="w-[130px]"
            value={planning.reminderTime ?? planning.time}
            disabled={!backgroundAvailable || !planning.remindersEnabled}
            onChange={(e) => e.target.value && void savePlanning({ ...planning, reminderTime: e.target.value })}
          />
          <Toggle
            label="Reminder alerts"
            checked={planning.remindersEnabled}
            onChange={(remindersEnabled) => backgroundAvailable && void savePlanning({ ...planning, remindersEnabled })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <span className="font-medium">Launch at startup</span>
          <span className="text-xs text-muted">Daybook starts in the menu bar when you log in, so reminders still arrive.</span>
        </div>
        <Toggle label="Launch at startup" checked={launch} onChange={(enabled) => backgroundAvailable && void toggleLaunch(enabled)} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="max-w-[340px] text-xs text-muted">
          Closing the window keeps Daybook running in the menu bar. Use Quit Daybook in its menu (or ⌘Q) to stop it.
        </span>
        <Button size="sm" disabled={!backgroundAvailable} onClick={() => void test()}>
          Send a test notification
        </Button>
      </div>

      {note ? (
        <p role={note.error ? 'alert' : 'status'} className={note.error ? 'm-0 rounded-lg bg-urg-bg px-3 py-2 text-[13px] text-urg' : 'm-0 text-[13px] text-muted'}>
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
