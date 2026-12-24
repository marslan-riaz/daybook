import { create } from 'zustand';
import { getActiveWorkspace, getPreferences, getRepositories, getRepositoriesFor } from '@/data';
import {
  DEFAULT_DISPLAY_PREFS,
  isDateOrder,
  isTimeFormat,
  setDisplayPrefs,
  type DateOrder,
  type TimeFormat,
  type WeekStartsOn,
} from '@/domain/display';
import type { ThemeSetting } from '@/domain/types';
import { parseWorkingDays } from '@/domain/workCalendar';
import { DEFAULT_CLAUDE_TIMEOUT_MINUTES, MAX_CLAUDE_TIMEOUT_MINUTES } from '@/domain/claudeRun';

const clampTimeout = (minutes: number) =>
  Number.isInteger(minutes) && minutes >= 1 ? Math.min(minutes, MAX_CLAUDE_TIMEOUT_MINUTES) : DEFAULT_CLAUDE_TIMEOUT_MINUTES;
import { SHARED_SETTING_KEYS, workspaceInfo, type WorkspaceId } from '@/domain/workspaces';

interface SettingsState {
  loaded: boolean;
  /** Set when a setting could not be read or saved. */
  error: string | null;
  clearError: () => void;
  /** The workspace the per-workspace values (working days, ...) were loaded from. */
  workspace: WorkspaceId | null;
  theme: ThemeSetting;
  /** Shown in the Dashboard greeting. Empty means no name. */
  displayName: string;
  /** Pre-filled estimate for new tasks, in minutes. */
  defaultTaskMinutes: number;
  /** Agents space: the billing repo "Run Claude once" may work in. Empty = not set. */
  billingRepoPath: string;
  /** Agents space: how long one Claude run may take, in minutes. */
  claudeTimeoutMinutes: number;
  timeFormat: TimeFormat;
  dateOrder: DateOrder;
  weekStartsOn: WeekStartsOn;
  /** ISO weekdays that are working days (default Monday to Friday). */
  workingDays: number[];
  /** Pause notifications on days off and leave. */
  quietOnDaysOff: boolean;
  /** False when the settings could not be read. */
  load: () => Promise<boolean>;
  setTheme: (theme: ThemeSetting) => Promise<void>;
  setDisplayName: (name: string) => Promise<void>;
  setDefaultTaskMinutes: (minutes: number) => Promise<void>;
  setBillingRepoPath: (path: string) => Promise<void>;
  setClaudeTimeoutMinutes: (minutes: number) => Promise<void>;
  setTimeFormat: (value: TimeFormat) => Promise<void>;
  setDateOrder: (value: DateOrder) => Promise<void>;
  setWeekStartsOn: (value: WeekStartsOn) => Promise<void>;
  setWorkingDays: (days: number[]) => Promise<void>;
  setQuietOnDaysOff: (value: boolean) => Promise<void>;
}

const isTheme = (value: string | undefined): value is ThemeSetting =>
  value === 'light' || value === 'dark' || value === 'system';

/** Shared preferences are app-wide (see `getPreferences`); the rest belong to the active workspace. */
async function persist(key: string, value: string) {
  try {
    const settings = SHARED_SETTING_KEYS.has(key) ? await getPreferences() : (await getRepositories()).settings;
    await settings.set(key, value);
  } catch (error) {
    console.error(`Could not save setting "${key}"`, error);
    useSettingsStore.setState({ error: `A setting was not saved: ${error instanceof Error ? error.message : String(error)}` });
  }
}

/** One workspace's settings, with the app-wide preferences on top. */
export async function readSettings(id: WorkspaceId): Promise<Record<string, string>> {
  const [own, shared] = await Promise.all([
    getRepositoriesFor(id).then((r) => r.settings.getAll()),
    getPreferences().then((preferences) => preferences.getAll()),
  ]);
  const all: Record<string, string> = {};
  for (const [key, value] of Object.entries(own)) if (!SHARED_SETTING_KEYS.has(key)) all[key] = value;
  for (const [key, value] of Object.entries(shared)) if (SHARED_SETTING_KEYS.has(key)) all[key] = value;
  return all;
}

/** Working days and quiet-days preference of any workspace (for notifications of the one not shown). */
export function workCalendarSettings(id: WorkspaceId, all: Record<string, string>) {
  const workspace = workspaceInfo(id);
  return {
    workingDays: all.workingDays ? parseWorkingDays(all.workingDays) : workspace.defaultWorkingDays,
    quietOnDaysOff: all.quietOnDaysOff === undefined ? workspace.defaultQuietOnDaysOff : all.quietOnDaysOff !== '0',
  };
}

export const useSettingsStore = create<SettingsState>((set) => ({
  loaded: false,
  error: null,
  clearError: () => set({ error: null }),
  workspace: null,
  theme: 'system',
  displayName: '',
  defaultTaskMinutes: 30,
  billingRepoPath: '',
  claudeTimeoutMinutes: DEFAULT_CLAUDE_TIMEOUT_MINUTES,
  ...DEFAULT_DISPLAY_PREFS,
  workingDays: workspaceInfo(getActiveWorkspace()).defaultWorkingDays,
  quietOnDaysOff: workspaceInfo(getActiveWorkspace()).defaultQuietOnDaysOff,

  async load() {
    try {
      const id = getActiveWorkspace();
      const all = await readSettings(id);
      // Ignore the answer if the workspace changed while this was loading.
      if (getActiveWorkspace() !== id) return false;
      const workspace = workspaceInfo(id);
      const minutes = Number(all.defaultTaskMinutes);
      const display = {
        timeFormat: isTimeFormat(all.timeFormat) ? all.timeFormat : DEFAULT_DISPLAY_PREFS.timeFormat,
        dateOrder: isDateOrder(all.dateOrder) ? all.dateOrder : DEFAULT_DISPLAY_PREFS.dateOrder,
        weekStartsOn: all.weekStartsOn === '0' ? 0 : 1,
      } as const;
      setDisplayPrefs(display);
      set({
        ...display,
        ...workCalendarSettings(workspace.id, all),
        loaded: true,
        workspace: id,
        theme: isTheme(all.theme) ? all.theme : 'system',
        displayName: all.displayName ?? '',
        defaultTaskMinutes: Number.isInteger(minutes) && minutes >= 0 ? minutes : 30,
        billingRepoPath: all.billingRepoPath ?? '',
        claudeTimeoutMinutes: clampTimeout(Number(all.claudeTimeoutMinutes)),
      });
      return true;
    } catch (error) {
      console.error('Could not load settings', error);
      set({ loaded: true, error: `Your settings could not be loaded: ${error instanceof Error ? error.message : String(error)}` });
      return false;
    }
  },

  async setTheme(theme) {
    set({ theme });
    await persist('theme', theme);
  },
  async setDisplayName(displayName) {
    set({ displayName });
    await persist('displayName', displayName);
  },
  async setBillingRepoPath(billingRepoPath) {
    set({ billingRepoPath });
    await persist('billingRepoPath', billingRepoPath);
  },
  async setClaudeTimeoutMinutes(value) {
    const claudeTimeoutMinutes = clampTimeout(value);
    set({ claudeTimeoutMinutes });
    await persist('claudeTimeoutMinutes', String(claudeTimeoutMinutes));
  },
  async setDefaultTaskMinutes(defaultTaskMinutes) {
    set({ defaultTaskMinutes });
    await persist('defaultTaskMinutes', String(defaultTaskMinutes));
  },
  // Display preferences: update the formatters first, then the store, so screens
  // re-rendered by the change already use the new format.
  async setTimeFormat(timeFormat) {
    setDisplayPrefs({ timeFormat });
    set({ timeFormat });
    await persist('timeFormat', timeFormat);
  },
  async setDateOrder(dateOrder) {
    setDisplayPrefs({ dateOrder });
    set({ dateOrder });
    await persist('dateOrder', dateOrder);
  },
  async setWorkingDays(days) {
    const workingDays = [...new Set(days)].sort();
    if (workingDays.length === 0) return;
    set({ workingDays });
    await persist('workingDays', workingDays.join(','));
  },
  async setQuietOnDaysOff(quietOnDaysOff) {
    set({ quietOnDaysOff });
    await persist('quietOnDaysOff', quietOnDaysOff ? '1' : '0');
  },
  async setWeekStartsOn(weekStartsOn) {
    setDisplayPrefs({ weekStartsOn });
    set({ weekStartsOn });
    await persist('weekStartsOn', String(weekStartsOn));
  },
}));

/** Applies the theme to <html> and follows the OS when set to "system". */
export function applyTheme(theme: ThemeSetting): () => void {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const update = () => {
    const dark = theme === 'dark' || (theme === 'system' && media.matches);
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  update();
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}
