import { isMacLocal } from './runtime';

/**
 * The desktop side of the local task bridge (src-tauri/src/bridge.rs). Rust watches the inbox
 * folder and emits each complete request; the app answers through `respondToBridge`, which
 * writes the response file atomically. Nothing here in a plain browser or in
 * cloud mode: a local tool has no cloud account, and the native side refuses its requests.
 */

export const bridgeAvailable = isMacLocal;

export interface BridgeInboxRequest {
  requestId: string;
  /** The request file's text, already checked to be well-formed JSON. */
  body: string;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: call } = await import('@tauri-apps/api/core');
  return call<T>(command, args);
}

/** Calls `handler` for each request in the inbox. Returns an unsubscribe function. */
export function onBridgeRequest(handler: (request: BridgeInboxRequest) => void): () => void {
  if (!isMacLocal) return () => {};
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void import('@tauri-apps/api/event').then(({ listen }) =>
    listen<BridgeInboxRequest>('bridge-request', (e) => handler(e.payload)).then(async (stop) => {
      if (cancelled) {
        stop();
        return;
      }
      unlisten = stop;
      // Ask for everything waiting now, including requests sent before the app was ready.
      await invoke('bridge_listening').catch((error) => console.error('Task bridge unavailable', error));
    }),
  );
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/**
 * Writes the response for a request and removes the request, but only if the request file
 * still holds `body` (a replacement sent meanwhile is processed on its own).
 */
export async function respondToBridge(requestId: string, body: string, response: string): Promise<void> {
  if (!isMacLocal) return;
  await invoke('bridge_respond', { requestId, body, response });
}
