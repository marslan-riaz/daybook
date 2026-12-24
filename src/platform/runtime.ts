/** True when running inside the Tauri desktop shell, false in a plain browser. */
export const isTauri: boolean = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type StorageMode = 'local' | 'cloud';

/**
 * Where the Mac app keeps its data in this run; null in a browser. The native side decides it at
 * launch (src-tauri/src/mode.rs) and sets it before the page loads. Anything but a clear 'local'
 * counts as cloud, so a mistake ends at the sign-in screen and never in this Mac's own tasks.
 */
export const macMode: StorageMode | null = isTauri
  ? (window as { __NUDGE_MODE__?: unknown }).__NUDGE_MODE__ === 'local' ? 'local' : 'cloud'
  : null;

/** Cloud mode only because the saved choice could not be read, for example damaged or blocked by macOS. */
export const macModeUnreadable: boolean =
  isTauri && (window as { __NUDGE_MODE_UNREADABLE__?: unknown }).__NUDGE_MODE_UNREADABLE__ === true;

/** The Mac app with its own SQLite files, folders and tools. */
export const isMacLocal: boolean = macMode === 'local';
/** The Mac app signed in to the cloud. */
export const isMacCloud: boolean = macMode === 'cloud';

/**
 * True when the data lives only in Supabase: the hosted web app (the `personal-cloud` web build, or
 * a browser run with VITE_NUDGE_WEB_MODE=personal) and the Mac app in cloud mode. Neither SQLite nor
 * local storage is ever used for it.
 */
export const isHosted: boolean =
  isMacCloud || (!isTauri && (import.meta.env.MODE === 'personal-cloud' || import.meta.env.VITE_NUDGE_WEB_MODE === 'personal'));
