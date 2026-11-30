/** True when running inside the Tauri desktop shell, false in a plain browser. */
export const isTauri: boolean = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
