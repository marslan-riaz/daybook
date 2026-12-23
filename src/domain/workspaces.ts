/**
 * Workspaces keep separate tracks (office work, personal life, work handed to agents) apart. Each one has its
 * own tasks, reminders, notes, leave and working days; switching never mixes them.
 * App-wide preferences (theme, name, time and date format, week start) are shared.
 */
export type WorkspaceId = 'office' | 'personal' | 'agents';

export interface WorkspaceInfo {
  id: WorkspaceId;
  label: string;
  /** Working days a new workspace starts with (ISO weekdays). */
  defaultWorkingDays: number[];
  /** Whether notifications pause on days off by default. */
  defaultQuietOnDaysOff: boolean;
}

export const WORKSPACES: readonly WorkspaceInfo[] = [
  { id: 'office', label: 'Office', defaultWorkingDays: [1, 2, 3, 4, 5], defaultQuietOnDaysOff: true },
  { id: 'personal', label: 'Personal', defaultWorkingDays: [1, 2, 3, 4, 5, 6, 7], defaultQuietOnDaysOff: false },
  { id: 'agents', label: 'Agents', defaultWorkingDays: [1, 2, 3, 4, 5, 6, 7], defaultQuietOnDaysOff: false },
];

export const WORKSPACE_IDS: readonly WorkspaceId[] = WORKSPACES.map((w) => w.id);

/** The workspace that holds the data created before workspaces existed, and the shared preferences. */
export const PRIMARY_WORKSPACE: WorkspaceId = 'office';

export const isWorkspaceId = (value: unknown): value is WorkspaceId => WORKSPACE_IDS.includes(value as WorkspaceId);

export const workspaceInfo = (id: WorkspaceId): WorkspaceInfo => WORKSPACES.find((w) => w.id === id) ?? WORKSPACES[0];

export const otherWorkspaces = (id: WorkspaceId): WorkspaceId[] => WORKSPACE_IDS.filter((w) => w !== id);

/** Settings keys shared by every workspace; they are stored in the primary workspace. */
export const SHARED_SETTING_KEYS = new Set(['theme', 'displayName', 'timeFormat', 'dateOrder', 'weekStartsOn']);
