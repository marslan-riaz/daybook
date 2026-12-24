import { Input } from '@/components/ui/field';
import { PageHeader, PageShell } from '@/components/ui/page';
import type { ThemeSetting } from '@/domain/types';
import { useSettingsStore } from '@/stores/settingsStore';
import { isHosted } from '@/platform/runtime';
import { AccessSettings } from './AccessSettings';
import { BackgroundSettings } from './BackgroundSettings';
import { ClaudeRunSettings } from './ClaudeRunSettings';
import { StorageSettings } from './StorageSettings';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { WorkCalendarSettings } from './WorkCalendarSettings';
import { DataSettings } from './DataSettings';
import { DisplaySettings } from './DisplaySettings';
import { ReminderTypesSettings } from './ReminderTypesSettings';
import { Choice, SettingRow, SettingsGroup } from './SettingRow';

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

/** All settings: appearance, defaults, date and time, notifications and startup, reminder types, backup and export. */
export function SettingsPage() {
  const { theme, displayName, defaultTaskMinutes, setTheme, setDisplayName, setDefaultTaskMinutes } = useSettingsStore();
  const workspace = useWorkspaceStore((s) => s.active);

  return (
    <PageShell className="max-w-[760px] gap-10">
      <PageHeader title="Settings" />

      <SettingsGroup id="settings-appearance" title="Appearance">
        <SettingRow title="Theme" description="Light, dark, or follow the system.">
          <Choice<ThemeSetting> label="Theme" value={theme} options={THEMES} onChange={(v) => void setTheme(v)} />
        </SettingRow>
        <SettingRow title="Your name" description="Shown in the Dashboard greeting.">
          <Input
            aria-label="Your name (shown in the Dashboard greeting)"
            className="w-[240px]"
            value={displayName}
            maxLength={40}
            onChange={(e) => void setDisplayName(e.target.value)}
          />
        </SettingRow>
        <SettingRow title="Default task duration" description="In minutes, used for new tasks.">
          <Input
            type="number"
            aria-label="Default task duration, in minutes"
            className="w-[110px] font-mono tabular-nums"
            min={0}
            max={600}
            step={5}
            value={defaultTaskMinutes}
            onChange={(e) => {
              const minutes = Math.floor(Number(e.target.value));
              if (Number.isFinite(minutes) && minutes >= 0 && minutes <= 600) void setDefaultTaskMinutes(minutes);
            }}
          />
        </SettingRow>
      </SettingsGroup>

      <DisplaySettings />

      <BackgroundSettings />

      <WorkCalendarSettings />

      {workspace === 'agents' && !isHosted ? <ClaudeRunSettings /> : null}

      <ReminderTypesSettings />

      <StorageSettings />

      <DataSettings />

      <AccessSettings />
    </PageShell>
  );
}
