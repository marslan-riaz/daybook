import type { AccountStatus, BuildSnapshot, TestObservation } from '@/domain/buildTest';
import { isMacLocal } from './runtime';

/**
 * The builder and the tester are separate, replaceable roles. The desktop app uses Claude to
 * build and Codex to test (src-tauri/src/build_test.rs); tests pass fakes. Neither role is
 * told about the other: the builder's frozen snapshot is the only hand-off.
 */

export interface PhaseInput {
  runId: string;
  selected: string;
  configured: string;
  expectedBase: string;
  prompt: string;
  timeoutSecs: number;
}

export interface BuilderAgent {
  id: string;
  label: string;
  /** Works in its own disposable checkout and returns its frozen proposal. */
  build(input: PhaseInput): Promise<BuildSnapshot>;
}

export interface TesterAgent {
  id: string;
  label: string;
  /** Builds and tests exactly the proposal with tree `expectedTree`, in its own checkout. */
  test(input: PhaseInput & { expectedTree: string; ticket: string }): Promise<TestObservation>;
}

export interface AccountChecker {
  /** Read-only status of each tool's account and billing route. */
  check(): Promise<AccountStatus[]>;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: call } = await import('@tauri-apps/api/core');
  return call<T>(command, args);
}

const desktopOnly = () => Promise.reject(new Error('Build and test works in the desktop app only.'));

export const claudeBuilder: BuilderAgent = {
  id: 'claude',
  label: 'Claude',
  build: (input) => (isMacLocal ? invoke<BuildSnapshot>('agent_build', { ...input }) : desktopOnly()),
};

export const codexTester: TesterAgent = {
  id: 'codex',
  label: 'Codex',
  test: (input) => (isMacLocal ? invoke<TestObservation>('agent_test', { ...input }) : desktopOnly()),
};

export const desktopAccounts: AccountChecker = {
  check: () => (isMacLocal ? invoke<AccountStatus[]>('agent_account_status') : desktopOnly()),
};
