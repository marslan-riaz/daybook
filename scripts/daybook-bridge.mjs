#!/usr/bin/env node
// Client for Nudge's local task bridge (src-tauri/src/bridge.rs). It drops a JSON request
// into the app's inbox folder and prints the JSON response. It never opens the database and
// never uses the network. Nudge must be running (the window may be hidden).
//
//   node scripts/daybook-bridge.mjs create --agent NAME --title "..." --date YYYY-MM-DD
//        [--workspace personal|office|agents] [--description "..."] [--start HH:mm] [--estimate-minutes N] [--request-id UUID]
//   node scripts/daybook-bridge.mjs status --task-id UUID [--workspace personal|office|agents] [--request-id UUID]
//   node scripts/daybook-bridge.mjs comment --task-id UUID --agent NAME --body "..." [--request-id UUID]
//   node scripts/daybook-bridge.mjs comments --task-id UUID
//
// --workspace is always sent in the request. It defaults to personal for create and status,
// and to agents for comment and comments (comments exist in the Agents space only).
// Common options: --dir PATH (or DAYBOOK_BRIDGE_DIR) for another bridge folder, --timeout SECONDS.
// Exit codes: 0 ok, 1 error response, 2 usage or setup problem, 3 no response in time.

import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE = `Usage:
  daybook-bridge create --agent NAME --title TEXT --date YYYY-MM-DD [--workspace personal|office|agents] [--description TEXT] [--start HH:mm] [--estimate-minutes N] [--request-id UUID]
  daybook-bridge status --task-id UUID [--workspace personal|office|agents] [--request-id UUID]
  daybook-bridge comment --task-id UUID --agent NAME --body TEXT [--request-id UUID]
  daybook-bridge comments --task-id UUID
Options: --workspace personal|office|agents (default personal; agents for comment/comments), --dir PATH (default: Nudge's app data folder, or DAYBOOK_BRIDGE_DIR), --timeout SECONDS (default 30)`;

/** Must match WORKSPACES in src/domain/workspaces.ts. */
const WORKSPACES = ['personal', 'office', 'agents'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function defaultBridgeDir() {
  if (process.env.DAYBOOK_BRIDGE_DIR) return process.env.DAYBOOK_BRIDGE_DIR;
  // Tauri's app data folder for the identifier com.daybook.app.
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', 'com.daybook.app', 'bridge');
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'com.daybook.app', 'bridge');
}

class UsageError extends Error {}

/** Builds the request object from command-line arguments. Throws UsageError. */
export function buildRequest(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      workspace: { type: 'string' },
      agent: { type: 'string' },
      title: { type: 'string' },
      body: { type: 'string' },
      date: { type: 'string' },
      description: { type: 'string' },
      start: { type: 'string' },
      'estimate-minutes': { type: 'string' },
      'task-id': { type: 'string' },
      'request-id': { type: 'string' },
      dir: { type: 'string' },
      timeout: { type: 'string' },
    },
  });
  const [command, ...extra] = positionals;
  if (extra.length > 0) throw new UsageError(`Unexpected argument: ${extra[0]}`);
  const id = (values['request-id'] ?? randomUUID()).toLowerCase();
  if (!UUID.test(id)) throw new UsageError('--request-id must be a UUID.');
  const workspace = values.workspace ?? (command === 'comment' || command === 'comments' ? 'agents' : 'personal');
  if (!WORKSPACES.includes(workspace)) throw new UsageError(`--workspace must be one of: ${WORKSPACES.join(', ')}.`);

  let request;
  if (command === 'create') {
    if (values.title === undefined || values.date === undefined || values.agent === undefined) {
      throw new UsageError('create needs --agent, --title and --date.');
    }
    const params = { agent: values.agent, title: values.title, scheduledDate: values.date };
    if (values.description !== undefined) params.description = values.description;
    if (values.start !== undefined) params.startTime = values.start;
    if (values['estimate-minutes'] !== undefined) {
      const minutes = Number(values['estimate-minutes']);
      if (!/^\d+$/.test(values['estimate-minutes'])) throw new UsageError('--estimate-minutes must be a whole number.');
      params.estimatedMinutes = minutes;
    }
    request = { version: 1, id, workspace, type: 'create_task', params };
  } else if (command === 'status') {
    if (values['task-id'] === undefined) throw new UsageError('status needs --task-id.');
    request = { version: 1, id, workspace, type: 'get_task_status', params: { taskId: values['task-id'] } };
  } else if (command === 'comment') {
    if (values['task-id'] === undefined || values.agent === undefined || values.body === undefined) {
      throw new UsageError('comment needs --task-id, --agent and --body.');
    }
    request = { version: 1, id, workspace, type: 'add_comment', params: { taskId: values['task-id'], agent: values.agent, body: values.body } };
  } else if (command === 'comments') {
    if (values['task-id'] === undefined) throw new UsageError('comments needs --task-id.');
    request = { version: 1, id, workspace, type: 'list_comments', params: { taskId: values['task-id'] } };
  } else {
    throw new UsageError(command ? `Unknown command: ${command}` : 'Give a command: create, status, comment or comments.');
  }
  const timeout = values.timeout === undefined ? 30 : Number(values.timeout);
  if (!Number.isFinite(timeout) || timeout <= 0) throw new UsageError('--timeout must be a positive number of seconds.');
  return { request, dir: values.dir ?? defaultBridgeDir(), timeoutMs: timeout * 1000 };
}

/** Writes the request into the inbox atomically: a hidden temp file, flushed, then renamed. */
export async function submit(dir, request) {
  const requests = join(dir, 'requests');
  const info = await stat(requests).catch(() => null);
  if (!info?.isDirectory()) {
    throw new UsageError(`No bridge inbox at ${requests}. Open Nudge once (it creates the folder), or pass --dir.`);
  }
  // A response left from an earlier try with this id would be stale: the app answers again.
  await rm(join(dir, 'responses', `${request.id}.json`), { force: true });
  const temp = join(requests, `.${request.id}.json.${process.pid}.tmp`);
  const handle = await open(temp, 'w', 0o600);
  try {
    await handle.writeFile(JSON.stringify(request));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, join(requests, `${request.id}.json`));
}

/** Waits for the response file, reads it, removes it. Returns null on timeout. */
export async function awaitResponse(dir, id, timeoutMs, pollMs = 100) {
  const file = join(dir, 'responses', `${id}.json`);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const text = await readFile(file, 'utf8').catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (text !== null) {
      await rm(file, { force: true });
      return JSON.parse(text);
    }
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export async function main(argv) {
  let parsed;
  try {
    parsed = buildRequest(argv);
    await submit(parsed.dir, parsed.request);
  } catch (error) {
    process.stderr.write(`${error.message}\n${error instanceof UsageError && !error.message.startsWith('No bridge') ? USAGE + '\n' : ''}`);
    return 2;
  }
  const response = await awaitResponse(parsed.dir, parsed.request.id, parsed.timeoutMs);
  if (response === null) {
    process.stderr.write(
      `No response within ${parsed.timeoutMs / 1000} s. Is Nudge running? The request stays queued; ` +
        `run the same command with --request-id ${parsed.request.id} to collect the answer.\n`,
    );
    return 3;
  }
  process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
  return response.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
