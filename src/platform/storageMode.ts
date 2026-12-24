import type { StorageMode } from './runtime';

/** Saves where the Mac app keeps its data and restarts it. Only ever called from the user's own choice. */
export async function switchStorageMode(mode: StorageMode): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_storage_mode', { mode });
}
