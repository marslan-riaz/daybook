import { isMacCloud, isTauri } from './runtime';

/**
 * Desktop-only background features: the daily planning notification (scheduled in
 * Rust so it fires while the window is hidden), launch at login, and the events
 * the Rust side sends (a notification or the menu bar asking for a screen).
 *
 * In a plain browser (`npm run dev`) these report `available: false` and do nothing.
 */

export const backgroundAvailable = isTauri;

/**
 * Cloud mode: what the account may see reaches the Mac's notifications only between
 * `allowCloudNotifications` (signed in with access) and `clearCloudNotifications`.
 */
let paused = isMacCloud;

export function allowCloudNotifications(): void {
  paused = false;
}

/**
 * Forgets every cloud reminder and count on the native side and in Notification Center. With
 * `pause` nothing new is accepted until access is confirmed again, even from work still under way.
 */
export async function clearCloudNotifications({ pause }: { pause: boolean }): Promise<void> {
  if (!isMacCloud) return;
  if (pause) paused = true;
  await invoke('clear_cloud_notifications');
}

/** Notification preferences, kept by the Rust scheduler. */
export interface PlanningReminder {
  /** The daily planning reminder. */
  enabled: boolean;
  /** `HH:mm`, local time. */
  time: string;
  /** Reminder due alerts. */
  remindersEnabled: boolean;
  /** `HH:mm` for reminders without a time; null = the planning time. */
  reminderTime: string | null;
}

export const DEFAULT_PLANNING_REMINDER: PlanningReminder = {
  enabled: true,
  time: '08:30',
  remindersEnabled: true,
  reminderTime: null,
};

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: call } = await import('@tauri-apps/api/core');
  return call<T>(command, args);
}

export async function getPlanningReminder(): Promise<PlanningReminder> {
  if (!isTauri) return DEFAULT_PLANNING_REMINDER;
  return { ...DEFAULT_PLANNING_REMINDER, ...(await invoke<Partial<PlanningReminder>>('get_planning_reminder')) };
}

export async function setPlanningReminder(config: PlanningReminder): Promise<void> {
  if (!isTauri) return;
  await invoke('set_planning_reminder', { config });
}

/** Today's numbers for the planning notification text. */
export async function updateDaySummary(summary: { date: string; pending: number; overdue: number }): Promise<void> {
  if (!isTauri || paused) return;
  await invoke('update_day_summary', { summary });
}

/** Reminder due alerts (computed by `reminderAlerts` in the domain); the Rust scheduler fires them. */
export async function setReminderAlerts(
  alerts: {
    key: string;
    reminderId: string;
    title: string;
    body: string;
    date: string;
    time: string | null;
    /** Fire even on the primary workspace's days off (its own workspace already placed it). */
    anyDay?: boolean;
  }[],
): Promise<void> {
  if (!isTauri || paused) return;
  await invoke('set_reminder_alerts', { alerts });
}

/** Working days and leaves, so the Rust scheduler stays quiet on days off. */
export async function setWorkCalendar(calendar: {
  quietOnDaysOff: boolean;
  workingDays: number[];
  leaves: { startDate: string; endDate: string }[];
}): Promise<void> {
  if (!isTauri || paused) return;
  await invoke('set_work_calendar', { calendar });
}

export async function sendTestNotification(): Promise<void> {
  if (!isTauri) throw new Error('Notifications work in the desktop app only.');
  await invoke('send_test_notification');
}

export async function getLaunchAtLogin(): Promise<boolean> {
  if (!isTauri) return false;
  return invoke<boolean>('get_launch_at_login');
}

export async function setLaunchAtLogin(enabled: boolean): Promise<void> {
  if (!isTauri) return;
  await invoke('set_launch_at_login', { enabled });
}

function listenTo(event: string, handler: (payload: string) => void): () => void {
  if (!isTauri) return () => {};
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void import('@tauri-apps/api/event').then(({ listen }) =>
    listen<string>(event, (e) => handler(e.payload)).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    }),
  );
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/** Calls `handler` when the desktop shell asks for a screen (e.g. "daily"). Returns an unsubscribe function. */
export const onNavigateRequest = (handler: (route: string) => void) => listenTo('navigate', handler);

/** Calls `handler` with a reminder id when its notification is clicked. */
export const onFocusReminder = (handler: (reminderId: string) => void) => listenTo('focus-reminder', handler);

/** Cloud mode: the native side asks, once a minute and also while the window is hidden, to check access and changes. */
export const onCloudCheck = (handler: () => void) => (isMacCloud ? listenTo('cloud-check', handler) : () => {});
