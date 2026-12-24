/** Tests only. Runs commands with NO confinement, which isolation.mts allows only beside a fixture marker. */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SYNTHETIC_MARKER, SYNTHETIC_MARKER_TEXT, type IsolationBackend } from '../isolation.mts';
import { spawnBounded } from '../process.mts';

export const unconfined: IsolationBackend = {
  id: 'synthetic-unconfined',
  kind: 'synthetic-unconfined',
  probe: async () => ({ networkDenied: false, deniedPathsUnreachable: false, outsideWritesDenied: false, descendantsTerminated: false }),
  run: (policy, c) => spawnBounded(c.program, c.args, policy.checkout, c.timeoutMs),
};

/** Marks a folder that holds only a test's own repository, state and checkouts. */
export const markSynthetic = (fixture: string) => writeFile(path.join(fixture, SYNTHETIC_MARKER), SYNTHETIC_MARKER_TEXT);
