import { Bot, Briefcase, House, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { WorkspaceId } from '@/domain/workspaces';
import { cn } from '@/lib/utils';

/**
 * The look of the sidebar, without any storage. `Sidebar` (Mac app) and `HostedShell` (web app)
 * both render these, so the two stay the same.
 */
const APP_NAME = import.meta.env.VITE_APP_NAME || 'Nudge';

export const WORKSPACE_ICONS: Record<WorkspaceId, LucideIcon> = { office: Briefcase, personal: House, agents: Bot };

export function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2.5">
      <svg aria-hidden="true" width="26" height="26" viewBox="0 0 26 26" className="shrink-0">
        <rect width="26" height="26" rx="7" className="fill-accent" />
        <path d="M12.4 5.6c-3 0-4.6 2.2-4.6 4.9v3.3l-1.7 2.2h12.6l-1.7-2.2v-3.3c0-2.7-1.6-4.9-4.6-4.9z" className="fill-on-accent" />
        <circle cx="12.4" cy="18.5" r="1.5" className="fill-on-accent" />
        <line x1="19.6" y1="8.2" x2="21.3" y2="6.5" strokeWidth="1.6" strokeLinecap="round" className="stroke-signal" />
        <line x1="20.2" y1="11.9" x2="22.4" y2="11.9" strokeWidth="1.6" strokeLinecap="round" className="stroke-signal" />
      </svg>
      <span className="font-display text-[17px] font-semibold tracking-[-0.02em]">{APP_NAME}</span>
    </div>
  );
}

export function SidebarFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <nav aria-label="Main" className={cn('flex w-[232px] shrink-0 flex-col gap-5 border-r border-line bg-side px-3 py-5', className)}>
      <Brand />
      {children}
    </nav>
  );
}

export function SidebarItem({ icon: Icon, label, active = false, onClick, children }: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick: () => void;
  /** A count on the right. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'relative flex h-9 cursor-pointer items-center gap-2.5 rounded-[8px] border-0 px-2.5 text-left font-medium transition-colors',
        active ? 'bg-panel text-text shadow-card' : 'bg-transparent text-muted hover:bg-raised hover:text-text',
      )}
    >
      {active ? <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-[2px] rounded-full bg-signal" /> : null}
      <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
      <span className="flex-1">{label}</span>
      {children}
    </button>
  );
}

/** The tray the workspace tiles sit in, and one tile's classes. */
export const workspaceTray = 'grid gap-0.5 rounded-[9px] border border-line bg-bg p-0.5';
export const workspaceTile = (selected: boolean) =>
  cn(
    'flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-[7px] border-0 px-1 text-[12px] leading-none font-medium transition-colors',
    selected ? 'bg-panel text-text shadow-card' : 'bg-transparent text-muted hover:bg-raised hover:text-text',
  );
