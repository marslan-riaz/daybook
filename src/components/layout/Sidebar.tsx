import {
  CalendarDays,
  CircleCheck,
  ClipboardPaste,
  Columns3,
  LayoutDashboard,
  ListChecks,
  Mail,
  Search,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { SearchDialog } from '@/features/search/SearchDialog';
import { cn } from '@/lib/utils';
import { useEffect, useState } from 'react';
import { dueReminders, toLocalDateTime } from '@/domain/reminders';
import { todayKey } from '@/domain/time';
import { useNow } from '@/hooks/useNow';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore, type Route } from '@/stores/uiStore';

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

const APP_NAME = import.meta.env.VITE_APP_NAME || 'Daybook';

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
    <nav aria-label="Main" className="flex w-[232px] shrink-0 flex-col gap-5 border-r border-line bg-side px-3 py-5">
      <div className="flex items-center gap-2.5 px-2.5">
        <svg aria-hidden="true" width="26" height="26" viewBox="0 0 26 26" className="shrink-0">
          <rect width="26" height="26" rx="7" className="fill-accent" />
          <path d="M8.2 14.2a4.8 4.8 0 0 1 9.6 0z" className="fill-signal" />
          <line x1="6.6" y1="14.2" x2="19.4" y2="14.2" strokeWidth="1.7" strokeLinecap="round" className="stroke-on-accent" />
          <line x1="9.4" y1="17.6" x2="16.6" y2="17.6" strokeWidth="1.7" strokeLinecap="round" className="stroke-on-accent opacity-45" />
        </svg>
        <span className="font-display text-[17px] font-semibold tracking-[-0.02em]">{APP_NAME}</span>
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
        {NAV.map(({ route: target, label, icon: Icon }) => {
          const active = route === target;
          return (
            <button
              key={target}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => navigate(target)}
              className={cn(
                'relative flex h-9 cursor-pointer items-center gap-2.5 rounded-[8px] border-0 px-2.5 text-left font-medium transition-colors',
                active ? 'bg-panel text-text shadow-card' : 'bg-transparent text-muted hover:bg-raised hover:text-text',
              )}
            >
              {active ? (
                <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-[2px] rounded-full bg-signal" />
              ) : null}
              <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
              <span className="flex-1">{label}</span>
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
            </button>
          );
        })}
      </div>
    </nav>
  );
}
