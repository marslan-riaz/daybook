import { Input } from '@/components/ui/field';

interface DurationInputProps {
  label: string;
  /** Total minutes. */
  value: number;
  onChange: (minutes: number) => void;
}

const clamp = (raw: string, max: number) => {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
};

/** Hours and minutes entered separately, stored as total minutes. */
export function DurationInput({ label, value, onChange }: DurationInputProps) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
      <legend className="mb-1 p-0 text-xs font-medium text-muted">{label}</legend>
      <div className="flex items-center gap-1.5">
        <Input
          type="number"
          min={0}
          max={99}
          inputMode="numeric"
          aria-label={`${label} hours`}
          value={hours}
          onChange={(e) => onChange(clamp(e.target.value, 99) * 60 + minutes)}
          className="px-2 text-center"
        />
        <span className="text-xs text-muted">h</span>
        <Input
          type="number"
          min={0}
          max={59}
          step={5}
          inputMode="numeric"
          aria-label={`${label} minutes`}
          value={minutes}
          onChange={(e) => onChange(hours * 60 + clamp(e.target.value, 59))}
          className="px-2 text-center"
        />
        <span className="text-xs text-muted">m</span>
      </div>
    </fieldset>
  );
}
