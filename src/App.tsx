import { X } from 'lucide-react';
import { useEffect } from 'react';
import { SearchDialog } from '@/features/search/SearchDialog';
import { workspaceInfo } from '@/domain/workspaces';
import { getActiveWorkspace } from '@/data';
import { isHosted } from '@/platform/runtime';
import { useShortcuts } from '@/hooks/useShortcuts';
import { useBackgroundSync } from '@/hooks/useBackgroundSync';
import { useTaskBridge } from '@/hooks/useTaskBridge';
import { ThemeToggle } from '@/components/ThemeToggle';
import { AppShell } from '@/components/layout/AppShell';
import { PhoneBar } from '@/components/layout/PhoneBar';
import { Sidebar } from '@/components/layout/Sidebar';
import { HeaderTools } from '@/components/ui/page';
import { DailyPage } from '@/features/daily/DailyPage';
import { TaskFormDialog } from '@/features/daily/TaskFormDialog';
import { CalendarPage } from '@/features/calendar/CalendarPage';
import { CompletedPage } from '@/features/completed/CompletedPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { QuickImportPage } from '@/features/import/QuickImportPage';
import { LeaveDialog } from '@/features/leaves/LeaveDialog';
import { ReminderFormDialog } from '@/features/reminders/ReminderFormDialog';
import { RemindersPage } from '@/features/reminders/RemindersPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { WeeklyPage } from '@/features/weekly/WeeklyPage';
import { useLeaveStore } from '@/stores/leaveStore';
import { useReminderStore } from '@/stores/reminderStore';
import { applyTheme, useSettingsStore } from '@/stores/settingsStore';
import { OverviewPage } from '@/features/overview/OverviewPage';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore, type Route } from '@/stores/uiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

function Page({ route }: { route: Route }) {
  switch (route) {
    case 'overview':
      return <OverviewPage />;
    case 'dashboard':
      return <DashboardPage />;
    case 'daily':
      return <DailyPage />;
    case 'settings':
      return <SettingsPage />;
    case 'weekly':
      return <WeeklyPage />;
    case 'import':
      return <QuickImportPage />;
    case 'calendar':
      return <CalendarPage />;
    case 'reminders':
      return <RemindersPage />;
    case 'completed':
      return <CompletedPage />;
  }
}

export default function App() {
  const route = useUiStore((s) => s.route);
  const theme = useSettingsStore((s) => s.theme);
  // Changing time/date format or week start redraws the screen with the new formatters.
  const displayKey = useSettingsStore((s) => `${s.timeFormat}|${s.dateOrder}|${s.weekStartsOn}`);
  const loadSettings = useSettingsStore((s) => s.load);
  // Switching workspace redraws every screen from the new workspace's data.
  const workspace = useWorkspaceStore((s) => s.active);
  // Over a network a switch takes a moment. The old space's screen must not stay usable meanwhile.
  const opening = useWorkspaceStore((s) => s.switching) && isHosted;
  const searchOpen = useUiStore((s) => s.searchOpen);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const settingsError = useSettingsStore((s) => s.error);
  const clearSettingsError = useSettingsStore((s) => s.clearError);
  const refresh = useTaskStore((s) => s.refresh);
  const taskError = useTaskStore((s) => s.error);
  const clearTaskError = useTaskStore((s) => s.clearError);
  const reminderError = useReminderStore((s) => s.error);
  const clearReminderError = useReminderStore((s) => s.clearError);
  const loadReminders = useReminderStore((s) => s.load);
  const leaveError = useLeaveStore((s) => s.error);
  const clearLeaveError = useLeaveStore((s) => s.clearError);
  const loadLeaves = useLeaveStore((s) => s.load);
  const error = taskError ?? reminderError ?? leaveError ?? settingsError;
  const clearError = () => {
    clearTaskError();
    clearReminderError();
    clearLeaveError();
    clearSettingsError();
  };

  useEffect(() => {
    void loadSettings();
    void refresh();
    void loadReminders();
    void loadLeaves();
  }, [loadSettings, refresh, loadReminders, loadLeaves]);

  useEffect(() => applyTheme(theme), [theme]);
  useBackgroundSync();
  useTaskBridge();
  useShortcuts();

  return (
    <HeaderTools value={<ThemeToggle />}>
      <AppShell topBar={<PhoneBar />} sidebar={<Sidebar className="hidden md:flex" />} mainKey={`${workspace}|${displayKey}`}>
        {error ? (
          <div role="alert" className="mx-auto mb-6 flex w-full max-w-[1240px] items-center gap-3 rounded-[8px] bg-urg-bg px-4 py-2.5 text-urg">
            <span className="flex-1">{error}</span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={clearError}
              className="flex cursor-pointer border-0 bg-transparent p-1 text-urg"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {opening ? (
          <p role="status" className="m-0 text-muted">
            Opening {workspaceInfo(getActiveWorkspace()).label}…
          </p>
        ) : (
          <Page route={route} />
        )}
      </AppShell>
      <TaskFormDialog />
      <ReminderFormDialog />
      <LeaveDialog />
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </HeaderTools>
  );
}
