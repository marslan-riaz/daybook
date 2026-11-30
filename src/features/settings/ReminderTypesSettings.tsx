import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { REMINDER_TYPE_LABEL, TYPE_NAME_MAX } from '@/domain/reminders';
import type { CustomReminderType } from '@/domain/types';
import { useReminderStore } from '@/stores/reminderStore';

function TypeRow({ type }: { type: CustomReminderType }) {
  const { renameType, removeType } = useReminderStore();
  const inUse = useReminderStore((s) => s.reminders.filter((r) => r.type === type.id).length);
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const [name, setName] = useState(type.name);

  const save = async () => {
    if (await renameType(type.id, name)) setMode('view');
  };

  return (
    <li className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-b-0">
      {mode === 'rename' ? (
        <>
          <Input
            autoFocus
            aria-label={`New name for ${type.name}`}
            maxLength={TYPE_NAME_MAX}
            className="h-8 w-[220px]"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
          />
          <Button size="sm" variant="primary" onClick={() => void save()}>
            Save
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setName(type.name);
              setMode('view');
            }}
          >
            Cancel
          </Button>
        </>
      ) : (
        <>
          <span className="flex-1 font-medium">{type.name}</span>
          <span className="text-xs text-muted">
            {inUse} {inUse === 1 ? 'reminder' : 'reminders'}
          </span>
          {mode === 'delete' ? (
            <>
              <span className="text-xs text-muted">{inUse > 0 ? 'They will become “Other”.' : 'Delete it?'}</span>
              <Button size="sm" onClick={() => setMode('view')}>
                Keep
              </Button>
              <Button size="sm" variant="danger" onClick={() => void removeType(type.id)}>
                Delete type
              </Button>
            </>
          ) : (
            <>
              <Button size="icon" variant="ghost" aria-label={`Rename ${type.name}`} title="Rename" onClick={() => setMode('rename')}>
                <Pencil size={13} aria-hidden="true" />
              </Button>
              <Button size="icon" variant="ghost" aria-label={`Delete ${type.name}`} title="Delete" onClick={() => setMode('delete')}>
                <Trash2 size={13} aria-hidden="true" />
              </Button>
            </>
          )}
        </>
      )}
    </li>
  );
}

/** Settings: the built-in reminder types, plus the user's own (add, rename, delete). */
export function ReminderTypesSettings() {
  const types = useReminderStore((s) => s.types);
  const load = useReminderStore((s) => s.load);
  const addType = useReminderStore((s) => s.addType);
  const [name, setName] = useState('');

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (await addType(name)) setName('');
  };

  return (
    <section className="flex max-w-xl flex-col gap-4 rounded-[14px] border border-line bg-panel p-6 shadow-card">
      <div className="flex flex-col">
        <h2 className="m-0 font-display text-base font-semibold">Reminder types</h2>
        <span className="text-xs text-muted">
          Built in: {Object.values(REMINDER_TYPE_LABEL).join(', ')}. Add your own below or from the reminder dialog.
        </span>
      </div>

      {types.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {types.map((type) => (
            <TypeRow key={type.id} type={type} />
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[13px] text-muted">No types of your own yet.</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="New type name"
          placeholder="e.g. Approval, Phone call"
          maxLength={TYPE_NAME_MAX}
          className="h-9 w-[240px]"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void add()}
        />
        <Button disabled={!name.trim()} onClick={() => void add()}>
          <Plus size={14} aria-hidden="true" />
          Add type
        </Button>
      </div>
    </section>
  );
}
