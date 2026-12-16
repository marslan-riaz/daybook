import { useEffect } from 'react';
import { onBridgeRequest } from '@/platform/bridge';
import { answerBridgeRequest } from '@/stores/bridge';

/** Requests being processed, so a re-delivered request waits for the first run instead of racing it. */
const inFlight = new Set<string>();

/**
 * Answers the local task bridge (create Office tasks, read their status). Rust delivers the
 * requests as events, which reach the app while its window is hidden in the menu bar.
 */
export function useTaskBridge() {
  useEffect(
    () =>
      onBridgeRequest(({ requestId, body }) => {
        const key = requestId.toLowerCase();
        if (inFlight.has(key)) return;
        inFlight.add(key);
        answerBridgeRequest(requestId, body)
          .catch((error) => console.error('Task bridge request failed', error))
          .finally(() => inFlight.delete(key));
      }),
    [],
  );
}
