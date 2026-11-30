import { create } from 'zustand';
import { getRepositories } from '@/data';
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
import { DEFAULT_WORKING_DAYS, parseWorkingDays } from '@/domain/workCalendar';

interface SettingsState {
  loaded: boolean;
  theme: ThemeSetting;
  /** Shown in the Dashboard greeting. Empty means no name. */
  displayName: string;
  /** Pre-filled estimate for new tasks, in minutes. */
  defaultTaskMinutes: number;
  timeFormat: TimeFormat;
  dateOrder: DateOrder;
  weekStartsOn: WeekStartsOn;
  /** ISO weekdays that are working days (default Monday to Friday). */
  workingDays: number[];
  /** Pause notifications on days off and leave. */
  quietOnDaysOff: boolean;
  load: () => Promise<void>;
  setTheme: (theme: ThemeSetting) => Promise<void>;
  setDisplayName: (name: string) => Promise<void>;
  setDefaultTaskMinutes: (minutes: number) => Promise<void>;
  setTimeFormat: (value: TimeFormat) => Promise<void>;
  setDateOrder: (value: DateOrder) => Promise<void>;
  setWeekStartsOn: (value: WeekStartsOn) => Promise<void>;
  setWorkingDays: (days: number[]) => Promise<void>;
  setQuietOnDaysOff: (value: boolean) => Promise<void>;
}

const isTheme = (value: string | undefined): value is ThemeSetting =>
  value === 'light' || value === 'dark' || value === 'system';

async function persist(key: string, value: string) {
  try {
    const { settings } = await getRepositories();
    await settings.set(key, value);
  } catch (error) {
    console.error(`Could not save setting "${key}"`, error);
  }
}

export const useSettingsStore = create<SettingsState>((set) => ({
  loaded: false,
  theme: 'system',
  displayName: '',
  defaultTaskMinutes: 30,
  ...DEFAULT_DISPLAY_PREFS,
  workingDays: DEFAULT_WORKING_DAYS,
  quietOnDaysOff: true,

  async load() {
    try {
      const { settings } = await getRepositories();
      const all = await settings.getAll();
      const minutes = Number(all.defaultTaskMinutes);
      const display = {
        timeFormat: isTimeFormat(all.timeFormat) ? all.timeFormat : DEFAULT_DISPLAY_PREFS.timeFormat,
        dateOrder: isDateOrder(all.dateOrder) ? all.dateOrder : DEFAULT_DISPLAY_PREFS.dateOrder,
        weekStartsOn: all.weekStartsOn === '0' ? 0 : 1,
      } as const;
      setDisplayPrefs(display);
      set({
        ...display,
        workingDays: parseWorkingDays(all.workingDays),
        quietOnDaysOff: all.quietOnDaysOff !== '0',
        loaded: true,
        theme: isTheme(all.theme) ? all.theme : 'system',
        displayName: all.displayName ?? '',
        defaultTaskMinutes: Number.isInteger(minutes) && minutes >= 0 ? minutes : 30,
      });
    } catch (error) {
      console.error('Could not load settings', error);
      set({ loaded: true });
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
