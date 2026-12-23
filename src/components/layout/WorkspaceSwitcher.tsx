import { Bot, Briefcase, House, type LucideIcon } from 'lucide-react';
import { useEffect } from 'react';
import { cn } from '@/lib/utils';
import { WORKSPACES, type WorkspaceId } from '@/domain/workspaces';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const ICONS: Record<WorkspaceId, LucideIcon> = { office: Briefcase, personal: House, agents: Bot };

/** Office, Personal and Agents: separate tracks, each with its own tasks and reminders. ⌘1 / ⌘2 / ⌘3 switch. */
export function WorkspaceSwitcher() {
  const active = useWorkspaceStore((s) => s.active);
  const switching = useWorkspaceStore((s) => s.switching);
  const switchTo = useWorkspaceStore((s) => s.switchTo);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const index = Number(event.key) - 1;
      const target = WORKSPACES[index];
      if (!target) return;
      event.preventDefault();
      void switchTo(target.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [switchTo]);

  return (
    <div role="radiogroup" aria-label="Workspace" className="grid grid-cols-3 gap-0.5 rounded-[9px] border border-line bg-bg p-0.5">
      {WORKSPACES.map(({ id, label }, index) => {
        const selected = id === active;
        const Icon = ICONS[id];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={switching}
            title={`${label} (⌘${index + 1})`}
            onClick={() => void switchTo(id)}
            className={cn(
              'flex h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[7px] border-0 px-1 text-[12px] leading-none font-medium transition-colors disabled:cursor-default',
              selected ? 'bg-panel text-text shadow-card' : 'bg-transparent text-muted hover:bg-raised hover:text-text',
            )}
          >
            <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
            <span className="max-w-full truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
