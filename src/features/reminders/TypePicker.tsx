import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { TYPE_NAME_MAX, typeOptions, validateTypeName } from '@/domain/reminders';
import type { ReminderType } from '@/domain/types';
import { useReminderStore } from '@/stores/reminderStore';

/** Chooses a reminder type, and creates a new one on the spot with "New type". */
export function TypePicker({ value, onChange }: { value: ReminderType; onChange: (type: ReminderType) => void }) {
  const types = useReminderStore((s) => s.types);
  const addType = useReminderStore((s) => s.addType);
  const labelId = useId();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const create = async () => {
    const found = validateTypeName(name, types);
    if (found.length > 0) {
      setProblem(found.join(' '));
      return;
    }
    const created = await addType(name);
    if (!created) {
      setProblem('The type could not be saved.');
      return;
    }
    onChange(created.id);
    setAdding(false);
    setName('');
    setProblem(null);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] text-muted" id={labelId}>
        Type
      </span>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
        {typeOptions(types).map((option) => (
          <Button
            key={option.value}
            role="radio"
            aria-checked={value === option.value}
            size="sm"
            variant={value === option.value ? 'selected' : 'default'}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
        {!adding ? (
          <Button size="sm" variant="ghost" className="text-muted hover:text-text" onClick={() => setAdding(true)}>
            <Plus size={13} aria-hidden="true" />
            New type
          </Button>
        ) : null}
      </div>
      {adding ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            autoFocus
            aria-label="New type name"
            placeholder="e.g. Approval, Phone call"
            maxLength={TYPE_NAME_MAX}
            className="h-[30px] w-[220px]"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
            onKeyDown={(e) => {
              // Enter adds the type instead of submitting the reminder form.
              if (e.key === 'Enter') {
                e.preventDefault();
                void create();
              }
              if (e.key === 'Escape') {
                e.stopPropagation();
                setAdding(false);
              }
            }}
          />
          <Button size="sm" variant="primary" onClick={() => void create()}>
            Add type
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setAdding(false);
              setName('');
              setProblem(null);
            }}
          >
            Cancel
          </Button>
          {problem ? <span className="w-full text-[13px] text-urg">{problem}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
