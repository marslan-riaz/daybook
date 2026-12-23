import {
  CalendarDays,
  CircleCheck,
  ClipboardPaste,
  Columns3,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  Mail,
  Search,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { SearchDialog } from '@/features/search/SearchDialog';
import { useEffect, useState } from 'react';
import { dueReminders, toLocalDateTime } from '@/domain/reminders';
import { todayKey } from '@/domain/time';
import { useNow } from '@/hooks/useNow';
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

export function Sidebar() {
  const route = useUiStore((s) => s.route);
  const navigate = useUiStore((s) => s.navigate);
  const overdueCount = useTaskStore((s) => s.overdue.length);
  const reminders = useReminderStore((s) => s.reminders);
  const now = useNow(true, 60_000);
  const dueCount = dueReminders(reminders, todayKey(), toLocalDateTime(now)).length;
  const [searchOpen, setSearchOpen] = useState(false);
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

  // ⌘K (Ctrl+K elsewhere) opens search from any screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <SidebarFrame>
      <div className="flex flex-col gap-1.5">
        <SidebarItem icon={LayoutGrid} label="All spaces" active={route === 'overview'} onClick={() => navigate('overview')} />
        <WorkspaceSwitcher />
      </div>

      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex h-9 cursor-pointer items-center gap-2.5 rounded-[8px] border border-line bg-panel px-2.5 text-left text-muted shadow-card transition-colors hover:border-line-strong hover:text-text"
      >
        <Search size={15} aria-hidden="true" />
        <span className="flex-1 text-[13px]">Search</span>
        <kbd className="font-mono text-[11px] text-muted">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />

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
    </SidebarFrame>
  );
}
