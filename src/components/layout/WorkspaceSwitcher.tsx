import { useEffect } from 'react';
import { cn } from '@/lib/utils';
import { WORKSPACES } from '@/domain/workspaces';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { WORKSPACE_ICONS, workspaceTile, workspaceTray } from './SidebarView';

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
    <div role="radiogroup" aria-label="Workspace" className={cn(workspaceTray, 'grid-cols-3')}>
      {WORKSPACES.map(({ id, label }, index) => {
        const selected = id === active;
        const Icon = WORKSPACE_ICONS[id];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={switching}
            title={`${label} (⌘${index + 1})`}
            onClick={() => void switchTo(id)}
            className={cn(workspaceTile(selected), 'cursor-pointer disabled:cursor-default')}
          >
            <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
            <span className="max-w-full truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
