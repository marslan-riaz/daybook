import { getActiveWorkspace, getRepositoriesFor, type Repositories } from '@/data';
import type { WorkspaceId } from '@/domain/workspaces';
import { bridgeComment } from '@/domain/comments';
import type { TaskComment } from '@/domain/types';
import {
  bridgeFailure,
  bridgeOk,
  BridgeError,
  canonicalCreatePayload,
  draftFromCreateParams,
  originFromCreateParams,
  parseBridgeRequest,
  type BridgeRequest,
  type BridgeResponse,
} from '@/domain/bridge';
import { respondToBridge } from '@/platform/bridge';
import { useTaskStore } from './taskStore';

/**
 * Answers one request from the inbox against the workspace it names, whichever one is on
 * screen. Writes the response file, then refreshes the screens if a task was created there.
 */
export async function answerBridgeRequest(requestId: string, body: string): Promise<BridgeResponse> {
  let target: WorkspaceId | null = null;
  const response = await processBridgeRequest(body, requestId, (workspace) => {
    target = workspace;
    return getRepositoriesFor(workspace);
  });
  await respondToBridge(requestId, body, JSON.stringify(response));
  if (response.ok && 'replayed' in response.result && !response.result.replayed) {
    // A new task or a new comment: refresh what is on screen.
    // Show the new task if its workspace is on screen; other views reload on the version bump.
    if (getActiveWorkspace() === target) await useTaskStore.getState().refresh();
    useTaskStore.setState((s) => ({ version: s.version + 1 }));
  }
  return response;
}

/**
 * Applies one task bridge request to the workspace it names and returns the response.
 * The request (workspace included) is fully validated before `storageFor` is called, and
 * `storageFor` is called for the named workspace only: there is no fallback to the other.
 * Never throws: every failure becomes an error response.
 *
 * Creates are exactly-once per request id:
 * 1. the request is recorded with a freshly chosen task id (a replay gets the earlier record);
 * 2. the task is created with that id unless it already exists.
 * A crash between the two steps is finished by the replay without a second row.
 */
export async function processBridgeRequest(
  raw: string,
  fileId: string,
  storageFor: (workspace: WorkspaceId) => Promise<Repositories>,
): Promise<BridgeResponse> {
  let request: BridgeRequest;
  try {
    request = parseBridgeRequest(raw, fileId);
  } catch (error) {
    return toFailure(fileId.toLowerCase(), error);
  }
  try {
    const repos = await storageFor(request.workspace);
    switch (request.type) {
      case 'create_task':
        return await createTask(request, repos);
      case 'get_task_status':
        return await taskStatus(request, repos);
      case 'add_comment':
        return await addComment(request, repos);
      case 'list_comments':
        return await listComments(request, repos);
    }
  } catch (error) {
    return toFailure(request.id, error);
  }
}

function toFailure(id: string, error: unknown): BridgeResponse {
  if (error instanceof BridgeError) return bridgeFailure(id, error.code, error.message);
  console.error('Task bridge request failed', error);
  return bridgeFailure(id, 'internal', error instanceof Error ? error.message : String(error));
}

/** A request id belongs to one request: a comment's id may not be reused for anything else. */
async function rejectIfUsedByComment(id: string, repos: Repositories) {
  if (await repos.comments.getByRequest(id)) {
    throw new BridgeError('conflict', 'This request id was already used for a comment. Use a new id.');
  }
}

async function createTask(request: Extract<BridgeRequest, { type: 'create_task' }>, repos: Repositories) {
  await rejectIfUsedByComment(request.id, repos);
  const draft = draftFromCreateParams(request.params);
  const payload = canonicalCreatePayload(request.params);
  const record = await repos.bridge.claim({
    requestId: request.id,
    kind: 'create_task',
    payload,
    taskId: crypto.randomUUID(),
  });
  if (record.payload !== payload) {
    throw new BridgeError('conflict', 'This request id was already used for a different task. Use a new id.');
  }
  const created = await repos.tasks.createWithId(record.taskId, draft, originFromCreateParams(request.params));
  return bridgeOk(request.id, { taskId: record.taskId, replayed: !created });
}

async function taskStatus(request: Extract<BridgeRequest, { type: 'get_task_status' }>, repos: Repositories) {
  // A status request is read-only, but its id must not reuse a create request's or comment's id.
  await rejectIfUsedByComment(request.id, repos);
  if (await repos.bridge.get(request.id)) {
    throw new BridgeError('conflict', 'This request id was already used for a create request. Use a new id.');
  }
  const { taskId } = request.params;
  // Only tasks the bridge created in this workspace are visible to it.
  if (!(await repos.bridge.findByTask(taskId))) {
    throw new BridgeError('not_found', `No task created through the bridge in the ${request.workspace} workspace has this id.`);
  }
  const task = await repos.tasks.get(taskId);
  if (!task) throw new BridgeError('not_found', 'This task was deleted in Nudge, or its creation has not finished; retry the create request.');
  return bridgeOk(request.id, { taskId, status: task.status, completedAt: task.completedAt });
}

/**
 * Posts an agent's comment on a task in the Agents space, exactly once per request id: the
 * comment stores the request id (unique), so a replay returns the comment it already posted.
 */
async function addComment(request: Extract<BridgeRequest, { type: 'add_comment' }>, repos: Repositories) {
  const { taskId, agent, body } = request.params;
  if (await repos.bridge.get(request.id)) {
    throw new BridgeError('conflict', 'This request id was already used for a create request. Use a new id.');
  }
  const same = (c: TaskComment) => c.taskId === taskId && c.authorKind === 'agent' && c.authorName === agent && c.body === body;
  const earlier = await repos.comments.getByRequest(request.id);
  if (earlier) {
    if (!same(earlier)) throw new BridgeError('conflict', 'This request id was already used for a different comment. Use a new id.');
    return bridgeOk(request.id, { taskId, commentId: earlier.id, replayed: true });
  }
  if (!(await repos.tasks.get(taskId))) throw new BridgeError('not_found', 'No task in the agents workspace has this id.');
  const comment = await repos.comments.add({ taskId, authorKind: 'agent', authorName: agent, body }, request.id);
  // Two runs of the same request at once: the second gets the first's comment back.
  if (!same(comment)) throw new BridgeError('conflict', 'This request id was already used for a different comment. Use a new id.');
  return bridgeOk(request.id, { taskId, commentId: comment.id, replayed: false });
}

/** Every comment on a task in the Agents space, oldest first: agents' and the user's. */
async function listComments(request: Extract<BridgeRequest, { type: 'list_comments' }>, repos: Repositories) {
  const { taskId } = request.params;
  if (!(await repos.tasks.get(taskId))) throw new BridgeError('not_found', 'No task in the agents workspace has this id.');
  const comments = await repos.comments.listForTask(taskId);
  return bridgeOk(request.id, { taskId, comments: comments.map(bridgeComment) });
}
