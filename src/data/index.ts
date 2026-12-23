import { isHostedPersonal, isTauri } from '@/platform/runtime';
import { isWorkspaceId, PRIMARY_WORKSPACE, type WorkspaceId } from '@/domain/workspaces';
import type { Repositories } from './repositories/types';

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

let active: WorkspaceId = typeof window === 'undefined' ? PRIMARY_WORKSPACE : readActive();
const pending = new Map<WorkspaceId, Promise<Repositories>>();
/** Which workspace each storage object belongs to (see `workspaceOf`). */
const owners = new WeakMap<Repositories, WorkspaceId>();

/** The workspace a storage object belongs to; undefined for one made outside `getRepositoriesFor` (tests). */
export const workspaceOf = (repos: Repositories): WorkspaceId | undefined => owners.get(repos);

export const getActiveWorkspace = (): WorkspaceId => active;

/** Changes which workspace `getRepositories()` returns and remembers it for the next launch. */
export function setActiveWorkspace(id: WorkspaceId): void {
  active = id;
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
  // The hosted Personal preview reads and writes only through its cloud adapter. Refuse
  // rather than quietly opening a localStorage stand-in that would look like real data.
  if (isHostedPersonal) return Promise.reject(new Error('Local storage is disabled in the hosted Personal preview.'));
  let repos = pending.get(id);
  if (!repos) {
    repos = isTauri
      ? import('./repositories/sqlite').then((m) => m.createSqliteRepositories(DB_URLS[id]))
      : import('./repositories/local').then((m) => m.createLocalRepositories(window.localStorage, LOCAL_KEYS[id]));
    repos.then((r) => owners.set(r, id)).catch(() => {});
    pending.set(id, repos);
    // Let a later call retry if opening the database failed.
    repos.catch(() => pending.delete(id));
  }
  return repos;
}

/** Storage for the active workspace: the single entry point the stores and screens use. */
export const getRepositories = (): Promise<Repositories> => getRepositoriesFor(active);

export type { Repositories } from './repositories/types';
