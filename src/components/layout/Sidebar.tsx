import {
  CalendarDays,
  CircleCheck,
  ClipboardPaste,
  Columns3,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  LogOut,
  Mail,
  Search,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { dueReminders, toLocalDateTime } from '@/domain/reminders';
import { todayKey } from '@/domain/time';
import { useNow } from '@/hooks/useNow';
import { useAccountStore } from '@/stores/accountStore';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore, type Route } from '@/stores/uiStore';
import { SidebarFrame, SidebarItem } from './SidebarView';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

const NAV: { route: Route; label: string; icon: LucideIcon }[] = [
  { route: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { route: 'daily', label: 'Daily Tasks', icon: ListChecks },
  { route: 'weekly', label: 'Weekly Tasks', icon: Columns3 },
  { route: 'import', label: 'Quick Import', icon: ClipboardPaste },
  { route: 'calendar', label: 'Calendar', icon: CalendarDays },
  { route: 'reminders', label: 'Reminders', icon: Mail },
  { route: 'completed', label: 'Completed Tasks', icon: CircleCheck },
  { route: 'settings', label: 'Settings', icon: Settings },
];

/** `onNavigate` runs after any choice; the phone drawer closes itself with it. */
export function Sidebar({ className, onNavigate }: { className?: string; onNavigate?: () => void }) {
  const route = useUiStore((s) => s.route);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const account = useAccountStore((s) => s.account);
  const navigate = (target: Route) => {
    useUiStore.getState().navigate(target);
    onNavigate?.();
  };
  const overdueCount = useTaskStore((s) => s.overdue.length);
  const reminders = useReminderStore((s) => s.reminders);
  const now = useNow(true, 60_000);
  const dueCount = dueReminders(reminders, todayKey(), toLocalDateTime(now)).length;
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

  return (
    <SidebarFrame className={className}>
      <div className="flex flex-col gap-1.5">
        <SidebarItem icon={LayoutGrid} label="All spaces" active={route === 'overview'} onClick={() => navigate('overview')} />
        <WorkspaceSwitcher onSwitch={onNavigate} />
      </div>

      <button
        type="button"
        onClick={() => {
          onNavigate?.();
          setSearchOpen(true);
        }}
        className="flex h-9 cursor-pointer items-center gap-2.5 rounded-[8px] border border-line bg-panel px-2.5 text-left text-muted shadow-card transition-colors hover:border-line-strong hover:text-text"
      >
        <Search size={15} aria-hidden="true" />
        <span className="flex-1 text-[13px]">Search</span>
        <kbd className="font-mono text-[11px] text-muted">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>

      <div className="flex flex-col gap-0.5">
        {NAV.map(({ route: target, label, icon }) => (
          <SidebarItem key={target} icon={icon} label={label} active={route === target} onClick={() => navigate(target)}>
            {target === 'daily' && overdueCount > 0 ? (
              <span className="font-mono text-xs text-urg tabular-nums" aria-label={`${overdueCount} overdue`}>
                {overdueCount}
              </span>
            ) : null}
            {target === 'reminders' && dueCount > 0 ? (
              <span className="font-mono text-xs text-urg tabular-nums" aria-label={`${dueCount} due`}>
                {dueCount}
              </span>
            ) : null}
          </SidebarItem>
        ))}
      </div>

      {account ? (
        <div className="mt-auto flex flex-col gap-1 border-t border-line pt-3">
          <span className="truncate px-2.5 text-[12px] text-muted" title={account.email}>
            {account.email}
          </span>
          <SidebarItem icon={LogOut} label="Sign out" onClick={account.signOut} />
        </div>
      ) : null}
    </SidebarFrame>
  );
}
