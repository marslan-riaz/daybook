import { isHosted, isTauri } from '@/platform/runtime';
import { isWorkspaceId, PRIMARY_WORKSPACE, WORKSPACES, type WorkspaceId, type WorkspaceInfo } from '@/domain/workspaces';
import type { Repositories, SettingsRepository } from './repositories/types';

const ACTIVE_KEY = 'daybook.workspace';

/** SQLite file per workspace. Office keeps the original file, so existing data stays there. */
const DB_URLS: Record<WorkspaceId, string> = {
  office: 'sqlite:daybook.db',
  personal: 'sqlite:personal.db',
  agents: 'sqlite:agents.db',
};

/** localStorage document per workspace for the browser stand-in. */
const LOCAL_KEYS: Record<WorkspaceId, string> = {
  office: 'daybook.dev.v1',
  personal: 'daybook.dev.personal.v1',
  agents: 'daybook.dev.agents.v1',
};

function readActive(): WorkspaceId {
  try {
    const stored = window.localStorage.getItem(ACTIVE_KEY);
    return isWorkspaceId(stored) ? stored : PRIMARY_WORKSPACE;
  } catch {
    return PRIMARY_WORKSPACE;
  }
}

let active: WorkspaceId = typeof window === 'undefined' || isHosted ? PRIMARY_WORKSPACE : readActive();

/** What the hosted app reads and writes, set once an account is signed in and has access. */
export interface HostedBackend {
  /** Spaces the account may open; the database enforces the same list. */
  workspaces: WorkspaceId[];
  open: (id: WorkspaceId) => Repositories;
  /** The signed-in person's own preferences. */
  preferences: SettingsRepository;
}
let hosted: HostedBackend | null = null;

/** Connects the hosted app's storage. Call before loading the app, whose stores start from the active workspace. */
export function connectHosted(backend: HostedBackend, start?: string): void {
  hosted = backend;
  active = backend.workspaces.find((id) => id === start) ?? backend.workspaces[0] ?? PRIMARY_WORKSPACE;
  pending.clear();
}

/** Updates which spaces the account may open, after the owner granted or revoked one. */
export function setHostedWorkspaces(ids: WorkspaceId[]): void {
  if (hosted) hosted.workspaces = ids;
}

/** The workspaces that can be opened: all of them on the Mac, the granted ones in the hosted app. */
export const availableWorkspaces = (): readonly WorkspaceInfo[] =>
  isHosted ? WORKSPACES.filter((w) => hosted?.workspaces.includes(w.id)) : WORKSPACES;
const pending = new Map<WorkspaceId, Promise<Repositories>>();
/** Which workspace each storage object belongs to (see `workspaceOf`). */
const owners = new WeakMap<Repositories, WorkspaceId>();

/** The workspace a storage object belongs to; undefined for one made outside `getRepositoriesFor` (tests). */
export const workspaceOf = (repos: Repositories): WorkspaceId | undefined => owners.get(repos);

export const getActiveWorkspace = (): WorkspaceId => active;

/** Changes which workspace `getRepositories()` returns and remembers it for the next launch. */
export function setActiveWorkspace(id: WorkspaceId): void {
  active = id;
  if (isHosted) {
    hosted?.preferences.set('activeWorkspace', id).catch((error) => console.error('Could not remember the open space', error));
    return;
  }
  try {
    window.localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // Not remembered; the app still switches.
  }
}

/**
 * Storage for one workspace. Desktop builds get SQLite; a plain browser (`npm run dev`)
 * gets a localStorage-backed stand-in so the UI can be developed without the Tauri shell.
 */
export function getRepositoriesFor(id: WorkspaceId): Promise<Repositories> {
  // The hosted app reads and writes only through its cloud adapter. Refuse rather than
  // quietly opening a localStorage stand-in that would look like real data.
  if (isHosted && !hosted) return Promise.reject(new Error('Sign in to open your tasks.'));
  if (isHosted && !hosted!.workspaces.includes(id)) return Promise.reject(new Error('You do not have access to this space.'));
  let repos = pending.get(id);
  if (!repos) {
    repos = hosted ? Promise.resolve(hosted.open(id)) : openLocal(id);
    repos.then((r) => owners.set(r, id)).catch(() => {});
    pending.set(id, repos);
    // Let a later call retry if opening the database failed.
    repos.catch(() => pending.delete(id));
  }
  return repos;
}

function openLocal(id: WorkspaceId): Promise<Repositories> {
  // Written so the hosted build leaves both local adapters out entirely.
  if (import.meta.env.MODE === 'personal-cloud') return Promise.reject(new Error('Local storage is not part of the hosted app.'));
  return isTauri
    ? import('./repositories/sqlite').then((m) => m.createSqliteRepositories(DB_URLS[id]))
    : import('./repositories/local').then((m) => m.createLocalRepositories(window.localStorage, LOCAL_KEYS[id]));
}

/** Storage for the active workspace: the single entry point the stores and screens use. */
export const getRepositories = (): Promise<Repositories> => getRepositoriesFor(active);

/** App-wide preferences (`SHARED_SETTING_KEYS`): kept with the primary workspace on the Mac, per account in the hosted app. */
export async function getPreferences(): Promise<SettingsRepository> {
  return hosted ? hosted.preferences : (await getRepositoriesFor(PRIMARY_WORKSPACE)).settings;
}

export type { Repositories } from './repositories/types';
