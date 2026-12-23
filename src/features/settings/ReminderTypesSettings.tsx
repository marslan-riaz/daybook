import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { REMINDER_TYPE_LABEL, TYPE_NAME_MAX } from '@/domain/reminders';
import type { CustomReminderType } from '@/domain/types';
import { useReminderStore } from '@/stores/reminderStore';
import { SettingRow, SettingsGroup } from './SettingRow';

function TypeRow({ type }: { type: CustomReminderType }) {
  const { renameType, removeType } = useReminderStore();
  const inUse = useReminderStore((s) => s.reminders.filter((r) => r.type === type.id).length);
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const [name, setName] = useState(type.name);

  const save = async () => {
    if (await renameType(type.id, name)) setMode('view');
  };

  return (
    <li className="flex min-h-[57px] flex-wrap items-center gap-2 border-b border-line py-3">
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
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{type.name}</span>
          <span className="text-[13px] text-muted">
            <span className="font-mono tabular-nums">{inUse}</span> {inUse === 1 ? 'reminder' : 'reminders'}
          </span>
          {mode === 'delete' ? (
            <>
              <span className="text-[13px] text-muted">{inUse > 0 ? 'They will become “Other”.' : 'Delete it?'}</span>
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
    <SettingsGroup
      id="settings-types"
      title="Reminder types"
      description={`Built in: ${Object.values(REMINDER_TYPE_LABEL).join(', ')}. Add your own below or from the reminder dialog.`}
    >
      {types.length > 0 ? (
        types.map((type) => <TypeRow key={type.id} type={type} />)
      ) : (
        <SettingRow description="No types of your own yet." />
      )}
      <li className="flex flex-wrap items-center gap-2 border-b border-line py-3">
        <Input
          aria-label="New type name"
          placeholder="e.g. Approval, Phone call"
          maxLength={TYPE_NAME_MAX}
          className="h-[30px] w-[240px]"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void add()}
        />
        <Button size="sm" disabled={!name.trim()} onClick={() => void add()}>
          <Plus size={14} aria-hidden="true" />
          Add type
        </Button>
      </li>
    </SettingsGroup>
  );
}
