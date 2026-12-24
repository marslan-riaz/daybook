import type { ClaudePreflight, ClaudeRunOutcome } from '@/domain/claudeRun';
import { isMacLocal } from './runtime';

/**
 * Launching Claude needs the desktop shell (src-tauri/src/agent_run.rs). The store depends on
 * this interface, so tests pass a fake launcher and never start a real agent.
 */
export interface AgentLauncher {
  available: boolean;
  /** Where the claude command is, or null when it cannot be found. */
  claudePath(): Promise<string | null>;
  pickFolder(): Promise<string | null>;
  /** Rejects with a message when the folder may not be used. */
  preflight(selected: string, configured: string): Promise<ClaudePreflight>;
  runOnce(request: {
    runId: string;
    selected: string;
    configured: string;
    expectedBase: string;
    prompt: string;
    timeoutSecs: number;
  }): Promise<ClaudeRunOutcome>;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: call } = await import('@tauri-apps/api/core');
  return call<T>(command, args);
}

const desktopOnly = () => Promise.reject(new Error('Running Claude works in the desktop app only.'));

export const desktopLauncher: AgentLauncher = {
  available: isMacLocal,
  claudePath: () => (isMacLocal ? invoke<string | null>('agent_run_claude_path') : Promise.resolve(null)),
  pickFolder: () => (isMacLocal ? invoke<string | null>('pick_folder') : desktopOnly()),
  preflight: (selected, configured) => (isMacLocal ? invoke<ClaudePreflight>('agent_run_preflight', { selected, configured }) : desktopOnly()),
  runOnce: (request) => (isMacLocal ? invoke<ClaudeRunOutcome>('agent_run_claude_once', request) : desktopOnly()),
};
