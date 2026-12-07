import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { REPEAT_KIND_LABEL, WEEKDAYS, defaultRule, describeRule } from '@/domain/recurrence';
import { TASK_REPEAT_KINDS, type DateKey, type RepeatRule, type TaskRepeatKind } from '@/domain/types';

interface RepeatPickerProps {
  /** null = does not repeat. */
  value: RepeatRule | null;
  /** First date of the series; needed to describe weekly and monthly rules. */
  date: DateKey | null;
  onChange: (rule: RepeatRule | null) => void;
}

/** Chooses how a task repeats: daily, weekdays, weekly, selected days, monthly or every X days. */
export function RepeatPicker({ value, date, onChange }: RepeatPickerProps) {
  const disabled = date === null;

  return (
    <div className="flex flex-col gap-2">
      <Field label="Repeat">
        <select
          value={value?.kind ?? 'none'}
          disabled={disabled}
          onChange={(e) => {
            const kind = e.target.value;
            onChange(kind === 'none' || !date ? null : defaultRule(kind as TaskRepeatKind, date));
          }}
          className="h-9 rounded-[7px] border border-line bg-bg px-2 text-sm text-text hover:border-line-strong disabled:opacity-60"
        >
          <option value="none">Does not repeat</option>
          {TASK_REPEAT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {REPEAT_KIND_LABEL[kind]}
            </option>
          ))}
        </select>
      </Field>

      {disabled ? <span className="text-xs text-muted">Give the task a date to make it repeat.</span> : null}

      {value && (value.kind === 'weekly' || value.kind === 'days') ? (
        <div
          role="group"
          aria-label={value.kind === 'weekly' ? 'Day of the week' : 'Days of the week'}
          className="grid grid-cols-7 gap-1"
        >
          {WEEKDAYS.map((day) => {
            const on = value.weekdays.includes(day.iso);
            return (
              <Button
                key={day.iso}
                size="sm"
                aria-pressed={on}
                aria-label={day.long}
                variant={on ? 'selected' : 'default'}
                className="px-0"
                onClick={() => {
                  const weekdays =
                    value.kind === 'weekly'
                      ? [day.iso]
                      : on
                        ? value.weekdays.filter((d) => d !== day.iso)
                        : [...value.weekdays, day.iso].sort((a, b) => a - b);
                  onChange({ ...value, weekdays });
                }}
              >
                {day.short}
              </Button>
            );
          })}
        </div>
      ) : null}

      {value?.kind === 'interval' ? (
        <Field label="Every how many days">
          <Input
            type="number"
            min={1}
            max={365}
            value={value.intervalDays}
            onChange={(e) => onChange({ ...value, intervalDays: Math.floor(Number(e.target.value)) || 0 })}
          />
        </Field>
      ) : null}

      {value && date ? (
        <span className="text-xs text-muted">
          {describeRule(value, date)}, starting {date}.{' '}
          {value.kind === 'daily' || value.kind === 'weekdays'
            ? 'Skips days off and leave.'
            : value.kind === 'monthly' || value.kind === 'interval'
              ? 'Moves to the next working day when it lands on a day off or leave.'
              : 'Skips leave.'}
        </span>
      ) : null}
    </div>
  );
}
