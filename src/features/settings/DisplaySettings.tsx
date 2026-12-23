import { formatDate, formatStartTime } from '@/domain/time';
import type { DateOrder, TimeFormat, WeekStartsOn } from '@/domain/display';
import { useSettingsStore } from '@/stores/settingsStore';
import { Choice, SettingRow, SettingsGroup } from './SettingRow';

const SAMPLE = '2026-11-11';

/** Time format, date format and the first day of the week. */
export function DisplaySettings() {
  const { timeFormat, dateOrder, weekStartsOn, setTimeFormat, setDateOrder, setWeekStartsOn } = useSettingsStore();

  return (
    <SettingsGroup id="settings-display" title="Date and time">
      <SettingRow
        title="Time format"
        description={
          <>
            Shown as <span className="font-mono tabular-nums">{formatStartTime('14:30')}</span>
          </>
        }
      >
        <Choice<TimeFormat>
          label="Time format"
          value={timeFormat}
          onChange={(v) => void setTimeFormat(v)}
          options={[
            { value: '12h', label: '12-hour' },
            { value: '24h', label: '24-hour' },
          ]}
        />
      </SettingRow>

      <SettingRow
        title="Date format"
        description={
          <>
            Shown as <span className="font-mono tabular-nums">{formatDate(SAMPLE)}</span>
          </>
        }
      >
        <Choice<DateOrder>
          label="Date format"
          value={dateOrder}
          onChange={(v) => void setDateOrder(v)}
          options={[
            { value: 'dmy', label: formatDate(SAMPLE, 'dmy') },
            { value: 'mdy', label: formatDate(SAMPLE, 'mdy') },
            { value: 'iso', label: formatDate(SAMPLE, 'iso') },
          ]}
        />
      </SettingRow>

      <SettingRow title="Week starts on" description="Used by Weekly Tasks, the Calendar and the Dashboard.">
        <Choice<WeekStartsOn>
          label="Week starts on"
          value={weekStartsOn}
          onChange={(v) => void setWeekStartsOn(v)}
          options={[
            { value: 1, label: 'Monday' },
            { value: 0, label: 'Sunday' },
          ]}
        />
      </SettingRow>
    </SettingsGroup>
  );
}
