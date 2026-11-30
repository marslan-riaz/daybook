import { isTauri } from '@/platform/runtime';
import type { Repositories } from './repositories/types';

let pending: Promise<Repositories> | null = null;

/**
 * The single entry point to storage. Desktop builds get SQLite; a plain
 * browser (`npm run dev`) gets a localStorage-backed stand-in so the UI can be
 * developed with hot reload without the Tauri shell.
 */
export function getRepositories(): Promise<Repositories> {
  if (!pending) {
    pending = isTauri
      ? import('./repositories/sqlite').then((m) => m.createSqliteRepositories())
      : import('./repositories/local').then((m) => m.createLocalRepositories(window.localStorage));
    // Let a later call retry if opening the database failed.
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

export type { Repositories } from './repositories/types';
