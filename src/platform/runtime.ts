/** True when running inside the Tauri desktop shell, false in a plain browser. */
export const isTauri: boolean = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * True in the hosted Personal preview (the `personal-cloud` web build, or a browser run with
 * VITE_NUDGE_WEB_MODE=personal). Its tasks live only in the cloud: local storage is never used.
 */
export const isHostedPersonal: boolean =
  !isTauri && (import.meta.env.MODE === 'personal-cloud' || import.meta.env.VITE_NUDGE_WEB_MODE === 'personal');
