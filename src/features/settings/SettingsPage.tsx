import { Field, Input } from '@/components/ui/field';
import type { ThemeSetting } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/stores/settingsStore';
import { BackgroundSettings } from './BackgroundSettings';
import { WorkCalendarSettings } from './WorkCalendarSettings';
import { DataSettings } from './DataSettings';
import { DisplaySettings } from './DisplaySettings';
import { ReminderTypesSettings } from './ReminderTypesSettings';

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

/** All settings: appearance, defaults, date and time, notifications and startup, reminder types, backup and export. */
export function SettingsPage() {
  const { theme, displayName, defaultTaskMinutes, setTheme, setDisplayName, setDefaultTaskMinutes } = useSettingsStore();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">Settings</h1>

      <section className="flex max-w-xl flex-col gap-5 rounded-[14px] border border-line bg-panel p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col">
            <h2 className="m-0 font-display text-base font-semibold">Appearance</h2>
            <span className="text-xs text-muted">Theme</span>
          </div>
          <div role="radiogroup" aria-label="Theme" className="flex rounded-[10px] border border-line bg-side p-[3px]">
            {THEMES.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                onClick={() => void setTheme(value)}
                className={cn(
                  'h-7 cursor-pointer rounded-[7px] border-0 px-3.5 text-[13px]',
                  theme === value ? 'bg-panel font-semibold text-text shadow-card' : 'bg-transparent font-medium text-muted',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <Field label="Your name (shown in the Dashboard greeting)">
          <Input value={displayName} maxLength={40} onChange={(e) => void setDisplayName(e.target.value)} />
        </Field>

        <Field label="Default task duration, in minutes">
          <Input
            type="number"
            min={0}
            max={600}
            step={5}
            value={defaultTaskMinutes}
            onChange={(e) => {
              const minutes = Math.floor(Number(e.target.value));
              if (Number.isFinite(minutes) && minutes >= 0 && minutes <= 600) void setDefaultTaskMinutes(minutes);
            }}
          />
        </Field>
      </section>

      <DisplaySettings />

      <BackgroundSettings />

      <WorkCalendarSettings />

      <ReminderTypesSettings />

      <DataSettings />

    </div>
  );
}
