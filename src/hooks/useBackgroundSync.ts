import { useEffect } from 'react';
import { availableWorkspaces, getRepositoriesFor } from '@/data';
import { shiftDateKey, todayKey } from '@/domain/time';
import { reminderAlerts } from '@/domain/reminders';
import { PRIMARY_WORKSPACE, type WorkspaceId } from '@/domain/workspaces';
import { backgroundAvailable, onFocusReminder, onNavigateRequest, setReminderAlerts, setWorkCalendar, updateDaySummary } from '@/platform/background';
import { useLeaveStore, useWorkCalendar } from '@/stores/leaveStore';
import { readSettings, useSettingsStore, workCalendarSettings } from '@/stores/settingsStore';
import { useReminderStore } from '@/stores/reminderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUiStore, type Route } from '@/stores/uiStore';
import { revealReminder, useWorkspaceStore } from '@/stores/workspaceStore';

const ROUTES: Route[] = ['dashboard', 'daily', 'weekly', 'import', 'calendar', 'reminders', 'completed', 'settings'];

/** Whose days off keep the planning reminder quiet: Office, or without access to it the first space there is. */
function calendarWorkspace(): WorkspaceId {
  const spaces = availableWorkspaces();
  return spaces.find((w) => w.id === PRIMARY_WORKSPACE)?.id ?? spaces[0]?.id ?? PRIMARY_WORKSPACE;
}

/**
 * Keeps the desktop shell in step with the app:
 * - sends today's numbers to the planning notification whenever tasks change;
 * - when the date changes (the app runs for days in the menu bar), reloads so
 *   today's repeating tasks are created and Daily Tasks moves to the new day;
 * - opens the screen a notification or the menu bar asks for.
 */
export function useBackgroundSync() {
  const version = useTaskStore((s) => s.version);
  const reminders = useReminderStore((s) => s.reminders);
  const remindersLoaded = useReminderStore((s) => s.loaded);
  const reminderTypes = useReminderStore((s) => s.types);
  const calendar = useWorkCalendar();
  const quietOnDaysOff = useSettingsStore((s) => s.quietOnDaysOff);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  const leavesLoaded = useLeaveStore((s) => s.loaded);
  const workspace = useWorkspaceStore((s) => s.active);

  useEffect(() => {
    if (!backgroundAvailable) return;
    let cancelled = false;
    (async () => {
      try {
        // The planning notification counts the day across every workspace.
        const today = todayKey();
        const counts = await Promise.all(
          availableWorkspaces().map(async ({ id }) => {
            const { tasks } = await getRepositoriesFor(id);
            const [todayTasks, overdue] = await Promise.all([tasks.listByDate(today), tasks.listOverdue(today)]);
            return { pending: todayTasks.filter((t) => t.status === 'pending').length, overdue: overdue.length };
          }),
        );
        if (cancelled) return;
        await updateDaySummary({
          date: today,
          pending: counts.reduce((sum, c) => sum + c.pending, 0),
          overdue: counts.reduce((sum, c) => sum + c.overdue, 0),
        });
      } catch (error) {
        console.error('Could not update the planning summary', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [version, workspace]);

  // Reminder alerts depend on the date too (overdue follow-ups alert again each day);
  // the day-change check below bumps `version`, which re-runs this.
  // Every workspace's reminders notify, whichever one is on screen; each is placed with its
  // own working days and leave (a day off moves it to the next working day).
  useEffect(() => {
    if (!backgroundAvailable || !remindersLoaded || !settingsLoaded || !leavesLoaded) return;
    let cancelled = false;
    (async () => {
      const today = todayKey();
      const perWorkspace = await Promise.all(
        availableWorkspaces().map(async ({ id, label }) => {
          const repos = await getRepositoriesFor(id);
          const [list, types, leaves, settings] = await Promise.all([
            repos.reminders.list(),
            repos.reminderTypes.list(),
            repos.leaves.list(),
            readSettings(id),
          ]);
          const { workingDays, quietOnDaysOff: quiet } = workCalendarSettings(id, settings);
          return reminderAlerts(list, today, types, quiet ? { workingDays, leaves } : null).map((alert) => ({
            ...alert,
            body: `${label}: ${alert.body}`,
            // The scheduler's own day-off check uses the primary workspace's calendar.
            anyDay: id !== calendarWorkspace(),
          }));
        }),
      );
      if (!cancelled) await setReminderAlerts(perWorkspace.flat());
    })().catch((error) => console.error('Could not schedule reminder alerts', error));
    return () => {
      cancelled = true;
    };
  }, [reminders, reminderTypes, remindersLoaded, settingsLoaded, leavesLoaded, calendar, quietOnDaysOff, version, workspace]);

  // Repeating tasks follow working days and leave: re-place them when either changes.
  useEffect(() => {
    if (!settingsLoaded || !leavesLoaded) return;
    // Covers the next two months, so copies on new days off disappear everywhere at once.
    const today = todayKey();
    void useTaskStore
      .getState()
      .ensureRange(today, shiftDateKey(today, 62))
      .then(() => useTaskStore.setState((s) => ({ version: s.version + 1 })));
  }, [calendar, settingsLoaded, leavesLoaded]);

  // The scheduler keeps the planning reminder quiet on the primary (Office) workspace's days off.
  useEffect(() => {
    if (!backgroundAvailable || !settingsLoaded || !leavesLoaded) return;
    (async () => {
      const primary = calendarWorkspace();
      const [settings, leaves] = await Promise.all([
        readSettings(primary),
        getRepositoriesFor(primary).then((r) => r.leaves.list()),
      ]);
      const { workingDays, quietOnDaysOff: quiet } = workCalendarSettings(primary, settings);
      await setWorkCalendar({
        quietOnDaysOff: quiet,
        workingDays,
        leaves: leaves.map((l) => ({ startDate: l.startDate, endDate: l.endDate })),
      });
    })().catch((error) => console.error('Could not update working days', error));
  }, [calendar, quietOnDaysOff, settingsLoaded, leavesLoaded, workspace]);

  useEffect(() => {
    let day = todayKey();
    const timer = window.setInterval(() => {
      const now = todayKey();
      if (now === day) return;
      const store = useTaskStore.getState();
      // Follow the new day only if the user was looking at "today".
      const wasOnToday = store.selectedDate === day;
      day = now;
      void (wasOnToday ? store.setDate(now) : store.refresh()).then(() =>
        useTaskStore.setState((s) => ({ version: s.version + 1 })),
      );
      void useReminderStore.getState().load();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(
    () =>
      onFocusReminder((id) => {
        void revealReminder(id);
      }),
    [],
  );

  useEffect(
    () =>
      onNavigateRequest((route) => {
        if (!ROUTES.includes(route as Route)) return;
        if (route === 'daily') void useTaskStore.getState().setDate(todayKey());
        useUiStore.getState().navigate(route as Route);
      }),
    [],
  );
}
