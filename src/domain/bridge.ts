import { bridgeComment, COMMENT_MAX } from './comments';
import { emptyDraft, normalizeDraft, validateDraft } from './tasks';
import type { DateKey, TaskDraft, TaskOrigin, TaskStatus } from './types';
import { isWorkspaceId, WORKSPACE_IDS, type WorkspaceId } from './workspaces';

/**
 * The local task bridge: a request/response protocol a local assistant uses through a file
 * inbox (see src-tauri/src/bridge.rs and scripts/daybook-bridge.mjs). Pure rules only; the
 * processing lives in src/stores/bridge.ts.
 *
 * Request:  { "version": 1, "id": "<uuid>", "workspace": "personal" | "office" | "agents",
 *             "type": "create_task" | "get_task_status", "params": { ... } }
 *
 * The workspace is required and is the only storage a request touches, whichever workspace
 * is on screen. Each workspace keeps its own request ledger, so a request id is checked
 * against the named workspace only.
 * Response: { "version": 1, "id": "<uuid>", "ok": true, "result": { ... } }
 *         | { "version": 1, "id": "<uuid>", "ok": false, "error": { "code": "...", "message": "..." } }
 */

export const BRIDGE_PROTOCOL_VERSION = 1;

export type BridgeErrorCode = 'malformed_json' | 'invalid_request' | 'conflict' | 'not_found' | 'internal';

export interface CreateTaskParams {
  /** Who is creating the task ("Claude", "ChatGPT", ...); shown on the task as its source. */
  agent: string;
  title: string;
  description: string;
  /** The day the task is planned for (its Daily Tasks day). Nudge has no separate due date. */
  scheduledDate: DateKey;
  /** `HH:mm`, local. */
  startTime: string | null;
  /** Whole minutes; 0 = no estimate. */
  estimatedMinutes: number;
}

export interface AddCommentParams {
  taskId: string;
  /** Who is commenting ("Claude", "ChatGPT", ...). */
  agent: string;
  body: string;
}

/** Comments are a feature of the Agents space; the comment requests work there only. */
export const COMMENTS_WORKSPACE: WorkspaceId = 'agents';

export type BridgeRequest =
  | { id: string; workspace: WorkspaceId; type: 'create_task'; params: CreateTaskParams }
  | { id: string; workspace: WorkspaceId; type: 'get_task_status'; params: { taskId: string } }
  | { id: string; workspace: WorkspaceId; type: 'add_comment'; params: AddCommentParams }
  | { id: string; workspace: WorkspaceId; type: 'list_comments'; params: { taskId: string } };

export type BridgeComment = ReturnType<typeof bridgeComment>;

export type BridgeResult =
  | { taskId: string; replayed: boolean }
  | { taskId: string; status: TaskStatus; completedAt: string | null }
  | { taskId: string; commentId: string; replayed: boolean }
  | { taskId: string; comments: BridgeComment[] };

export type BridgeResponse =
  | { version: 1; id: string; ok: true; result: BridgeResult }
  | { version: 1; id: string; ok: false; error: { code: BridgeErrorCode; message: string } };

export class BridgeError extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export const DESCRIPTION_MAX = 5000;
export const AGENT_NAME_MAX = 60;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A real calendar date, `YYYY-MM-DD` (rejects 2026-02-31). */
export function isCalendarDate(value: unknown): value is DateKey {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** `HH:mm`, 00:00 to 23:59. */
export const isClockTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: readonly string[], where: string) {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    if (key === 'dueDate' || key === 'due' || key === 'deadline') {
      throw new BridgeError(
        'invalid_request',
        `Unknown field "${key}" in ${where}. Nudge tasks have no separate due date; use "scheduledDate" for the day the task is planned.`,
      );
    }
    throw new BridgeError('invalid_request', `Unknown field "${key}" in ${where}. Allowed: ${allowed.join(', ')}.`);
  }
}

/** A valid agent name, normalized; throws otherwise. */
function parseAgentName(agent: unknown, doing: string): string {
  if (typeof agent !== 'string' || !agent.trim()) {
    throw new BridgeError('invalid_request', `"agent" is required: the name of the agent ${doing}, e.g. "Claude".`);
  }
  // Letters, digits, spaces and . _ - ( ) only: a short label, not free text.
  if (agent.trim().length > AGENT_NAME_MAX || !/^[\p{L}\p{N} ._()-]+$/u.test(agent.trim())) {
    throw new BridgeError('invalid_request', `"agent" must be up to ${AGENT_NAME_MAX} letters, digits, spaces or . _ - ( ).`);
  }
  return agent.trim().replace(/\s+/g, ' ');
}

function parseTaskId(params: Record<string, unknown>): string {
  if (!isUuid(params.taskId)) throw new BridgeError('invalid_request', '"taskId" must be a task id (UUID).');
  return params.taskId.toLowerCase();
}

function requireCommentsWorkspace(workspace: WorkspaceId) {
  if (workspace !== COMMENTS_WORKSPACE) {
    throw new BridgeError('invalid_request', `Comments are available in the "${COMMENTS_WORKSPACE}" workspace only.`);
  }
}

function parseCreateParams(params: Record<string, unknown>): CreateTaskParams {
  rejectUnknownKeys(params, ['agent', 'title', 'description', 'scheduledDate', 'startTime', 'estimatedMinutes'], 'params');
  const { agent, title, description, scheduledDate, startTime, estimatedMinutes } = params;
  const agentName = parseAgentName(agent, 'creating the task');
  if (typeof title !== 'string') throw new BridgeError('invalid_request', '"title" is required and must be a string.');
  if (description !== undefined && description !== null && typeof description !== 'string') {
    throw new BridgeError('invalid_request', '"description" must be a string.');
  }
  if (typeof description === 'string' && description.length > DESCRIPTION_MAX) {
    throw new BridgeError('invalid_request', `"description" must be at most ${DESCRIPTION_MAX} characters.`);
  }
  if (!isCalendarDate(scheduledDate)) {
    throw new BridgeError('invalid_request', '"scheduledDate" is required and must be a real date, YYYY-MM-DD.');
  }
  if (startTime !== undefined && startTime !== null && !isClockTime(startTime)) {
    throw new BridgeError('invalid_request', '"startTime" must be HH:mm (24-hour), or omitted.');
  }
  if (estimatedMinutes !== undefined && estimatedMinutes !== null && (typeof estimatedMinutes !== 'number' || !Number.isInteger(estimatedMinutes))) {
    throw new BridgeError('invalid_request', '"estimatedMinutes" must be a whole number of minutes, or omitted.');
  }
  return {
    agent: agentName,
    title: title.trim(),
    description: typeof description === 'string' ? description.trim() : '',
    scheduledDate,
    startTime: typeof startTime === 'string' ? startTime : null,
    estimatedMinutes: typeof estimatedMinutes === 'number' ? estimatedMinutes : 0,
  };
}

/**
 * Parses and checks one request. `fileId` is the UUID from the inbox file name; the body's
 * `id` must match it. Throws a BridgeError describing the first problem.
 */
export function parseBridgeRequest(raw: string, fileId: string): BridgeRequest {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new BridgeError('malformed_json', 'The request is not valid JSON.');
  }
  if (!isObject(body)) throw new BridgeError('invalid_request', 'The request must be a JSON object.');
  rejectUnknownKeys(body, ['version', 'id', 'workspace', 'type', 'params'], 'the request');
  if (body.version !== BRIDGE_PROTOCOL_VERSION) {
    throw new BridgeError('invalid_request', `"version" must be ${BRIDGE_PROTOCOL_VERSION}.`);
  }
  if (!isUuid(body.id)) throw new BridgeError('invalid_request', '"id" must be a UUID.');
  const id = body.id.toLowerCase();
  if (id !== fileId.toLowerCase()) throw new BridgeError('invalid_request', '"id" does not match the request file name.');
  const choices = WORKSPACE_IDS.map((w) => `"${w}"`).join(', ');
  if (body.workspace === undefined) throw new BridgeError('invalid_request', `"workspace" is required: one of ${choices}.`);
  if (!isWorkspaceId(body.workspace)) throw new BridgeError('invalid_request', `"workspace" must be one of ${choices}.`);
  const workspace = body.workspace;
  if (!isObject(body.params)) throw new BridgeError('invalid_request', '"params" must be an object.');

  switch (body.type) {
    case 'create_task':
      return { id, workspace, type: 'create_task', params: parseCreateParams(body.params) };
    case 'get_task_status': {
      rejectUnknownKeys(body.params, ['taskId'], 'params');
      return { id, workspace, type: 'get_task_status', params: { taskId: parseTaskId(body.params) } };
    }
    case 'add_comment': {
      requireCommentsWorkspace(workspace);
      rejectUnknownKeys(body.params, ['taskId', 'agent', 'body'], 'params');
      const taskId = parseTaskId(body.params);
      const agent = parseAgentName(body.params.agent, 'commenting');
      const text = body.params.body;
      if (typeof text !== 'string' || !text.trim()) throw new BridgeError('invalid_request', '"body" is required: the comment text.');
      if (text.trim().length > COMMENT_MAX) throw new BridgeError('invalid_request', `"body" must be at most ${COMMENT_MAX} characters.`);
      return { id, workspace, type: 'add_comment', params: { taskId, agent, body: text.trim() } };
    }
    case 'list_comments': {
      requireCommentsWorkspace(workspace);
      rejectUnknownKeys(body.params, ['taskId'], 'params');
      return { id, workspace, type: 'list_comments', params: { taskId: parseTaskId(body.params) } };
    }
    default:
      throw new BridgeError('invalid_request', '"type" must be "create_task", "get_task_status", "add_comment" or "list_comments".');
  }
}

/**
 * Canonical JSON of normalized create parameters (fixed key order), compared on a replay.
 * The workspace is not in it: each workspace has its own ledger, so it is implied.
 */
export const canonicalCreatePayload = (p: CreateTaskParams): string =>
  JSON.stringify({
    agent: p.agent,
    title: p.title,
    description: p.description,
    scheduledDate: p.scheduledDate,
    startTime: p.startTime,
    estimatedMinutes: p.estimatedMinutes,
  });

/**
 * The task draft for a create request, through the same normalization and validation as the
 * Add task dialog. Throws a BridgeError listing the problems.
 */
export function draftFromCreateParams(p: CreateTaskParams): TaskDraft {
  const draft = normalizeDraft({
    ...emptyDraft(p.scheduledDate, p.estimatedMinutes),
    title: p.title,
    description: p.description,
    startTime: p.startTime,
  });
  const problems = validateDraft(draft);
  if (problems.length > 0) throw new BridgeError('invalid_request', problems.join(' '));
  return draft;
}

/** Tasks created through the bridge are marked as made by the named agent. */
export const originFromCreateParams = (p: CreateTaskParams): TaskOrigin => ({ source: 'agent', agentName: p.agent });

export const bridgeOk = (id: string, result: BridgeResult): BridgeResponse => ({
  version: BRIDGE_PROTOCOL_VERSION,
  id,
  ok: true,
  result,
});

export const bridgeFailure = (id: string, code: BridgeErrorCode, message: string): BridgeResponse => ({
  version: BRIDGE_PROTOCOL_VERSION,
  id,
  ok: false,
  error: { code, message },
});
