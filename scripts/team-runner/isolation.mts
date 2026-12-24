/**
 * The boundary between this worker and the repository code it runs.
 *
 * A fresh clone, a separate folder and a small environment are NOT a sandbox: code started that way
 * can read and write anything the account can, use the network, reach the Keychain, forge the local
 * receipts and leave processes behind. Only the operating system or a VM can prevent that, so
 * commands run through a backend, and a backend counts only once it has been verified and listed here.
 */
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ProcessResult } from './process.mts';

/**
 * Backends whose confinement was verified on the machine they run on and reviewed. EMPTY ON PURPOSE:
 * none exists, so nothing but synthetic fixtures can run. Adding an id here is a release decision;
 * README.md ("Isolation") lists what has to be shown first.
 */
export const VERIFIED_BACKENDS: readonly string[] = Object.freeze([]);

export interface IsolationPolicy {
  /** The only folder the code may write to, and its working directory. */
  checkout: string;
  /** Folders the code must not be able to read or write: worker state and the original repository. */
  denied: string[];
  network: 'none';
}
/** Measured by attempting each thing from inside the boundary, never assumed. */
export interface IsolationProof {
  networkDenied: boolean;
  deniedPathsUnreachable: boolean;
  outsideWritesDenied: boolean;
  descendantsTerminated: boolean;
}
export interface IsolationBackend {
  readonly id: string;
  readonly kind: 'os-enforced' | 'synthetic-unconfined' | 'synthetic-docker';
  probe(policy: IsolationPolicy): Promise<IsolationProof>;
  /** Resolves only when every process the command started has ended, within its time limit. */
  run(policy: IsolationPolicy, command: { program: string; args: string[]; timeoutMs: number }): Promise<ProcessResult>;
}

/** Tests put this file next to their fixture folders. Nothing else may run without confinement. */
export const SYNTHETIC_MARKER = '.nudge-synthetic-fixture';
export const SYNTHETIC_MARKER_TEXT = 'Synthetic fixture. No real repositories or data.\n';

export const contains = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

/** Throws unless this backend may run code for these folders. `folders[0]` is the worker state. */
export async function requireBackend(backend: IsolationBackend | undefined, folders: [string, ...string[]]): Promise<IsolationBackend> {
  if (backend?.kind === 'os-enforced' && VERIFIED_BACKENDS.includes(backend.id)) return backend;
  if (backend?.kind === 'synthetic-unconfined' || backend?.kind === 'synthetic-docker') {
    const fixture = path.dirname(await realpath(folders[0]));
    const marker = await readFile(path.join(fixture, SYNTHETIC_MARKER), 'utf8').catch(() => '');
    const inside = await Promise.all(folders.map(async (f) => contains(fixture, await realpath(f))));
    if (marker === SYNTHETIC_MARKER_TEXT && inside.every(Boolean)) return backend;
    throw new Error('Test-only execution is limited to synthetic test fixtures. Nothing was run.');
  }
  throw new Error('No verified isolation backend is available. Nothing was run.');
}

/** Checked again for the actual folders, immediately before running anything in them. */
export async function confirmBoundary(backend: IsolationBackend, policy: IsolationPolicy): Promise<void> {
  if (backend.kind === 'synthetic-unconfined') return; // Claims nothing; limited to fixtures above.
  const p = await backend.probe(policy);
  if (p?.networkDenied !== true || p.deniedPathsUnreachable !== true || p.outsideWritesDenied !== true || p.descendantsTerminated !== true)
    throw new Error('The isolation backend could not confirm its boundary. Nothing was run.');
}
