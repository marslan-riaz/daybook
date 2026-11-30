import { formatDate, formatStartTime } from '@/domain/time';
import type { DateOrder, TimeFormat, WeekStartsOn } from '@/domain/display';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/stores/settingsStore';

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-[10px] border border-line bg-side p-[3px]">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-7 cursor-pointer rounded-[7px] border-0 px-3 text-[13px] whitespace-nowrap',
            value === option.value ? 'bg-panel font-semibold text-text shadow-card' : 'bg-transparent font-medium text-muted',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const SAMPLE = '2026-11-11';

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-col">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-muted">{hint}</span>
      </div>
      {children}
    </div>
  );
}

/** Time format, date format and the first day of the week. */
export function DisplaySettings() {
  const { timeFormat, dateOrder, weekStartsOn, setTimeFormat, setDateOrder, setWeekStartsOn } = useSettingsStore();

  return (
    <section className="flex max-w-xl flex-col gap-5 rounded-[14px] border border-line bg-panel p-6 shadow-card">
      <h2 className="m-0 font-display text-base font-semibold">Date and time</h2>

      <Row title="Time format" hint={`Shown as ${formatStartTime('14:30')}`}>
        <Segmented<TimeFormat>
          label="Time format"
          value={timeFormat}
          onChange={(v) => void setTimeFormat(v)}
          options={[
            { value: '12h', label: '12-hour' },
            { value: '24h', label: '24-hour' },
          ]}
        />
      </Row>

      <Row title="Date format" hint={`Shown as ${formatDate(SAMPLE)}`}>
        <Segmented<DateOrder>
          label="Date format"
          value={dateOrder}
          onChange={(v) => void setDateOrder(v)}
          options={[
            { value: 'dmy', label: formatDate(SAMPLE, 'dmy') },
            { value: 'mdy', label: formatDate(SAMPLE, 'mdy') },
            { value: 'iso', label: formatDate(SAMPLE, 'iso') },
          ]}
        />
      </Row>

      <Row title="Week starts on" hint="Used by Weekly Tasks, the Calendar and the Dashboard.">
        <Segmented<WeekStartsOn>
          label="Week starts on"
          value={weekStartsOn}
          onChange={(v) => void setWeekStartsOn(v)}
          options={[
            { value: 1, label: 'Monday' },
            { value: 0, label: 'Sunday' },
          ]}
        />
      </Row>
    </section>
  );
}
