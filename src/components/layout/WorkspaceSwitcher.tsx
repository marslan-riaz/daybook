import { cn } from '@/lib/utils';
import { isHosted, isTauri } from '@/platform/runtime';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { WORKSPACE_ICONS, workspaceTile, workspaceTray } from './SidebarView';

/** Office, Personal and Agents: separate tracks, each with its own tasks and reminders. Shows the ones that can be opened. */
export function WorkspaceSwitcher({ onSwitch }: { onSwitch?: () => void }) {
  const active = useWorkspaceStore((s) => s.active);
  const available = useWorkspaceStore((s) => s.available);
  const switching = useWorkspaceStore((s) => s.switching);
  const switchTo = useWorkspaceStore((s) => s.switchTo);

  return (
    <div role="radiogroup" aria-label="Workspace" className={workspaceTray} style={{ gridTemplateColumns: `repeat(${available.length}, minmax(0, 1fr))` }}>
      {available.map(({ id, label }, index) => {
        const selected = id === active;
        const Icon = WORKSPACE_ICONS[id];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={switching}
            title={isHosted && !isTauri ? label : `${label} (⌘${index + 1})`}
            onClick={() => {
              void switchTo(id);
              onSwitch?.();
            }}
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
