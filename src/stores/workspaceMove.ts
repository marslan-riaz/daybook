import type { Repositories } from '@/data';
import type { Task } from '@/domain/types';

/**
 * Moves one task from one workspace's storage to another's. The task keeps its id and every
 * field (status, times, notes, source, images, comments); a repeating occurrence arrives as a one-off,
 * because its series stays behind.
 *
 * Order matters for safety: the copy is written to the target first, then the original is
 * soft-deleted. A failure in between leaves the task in both places, never in neither.
 * A task created through the task bridge keeps its ledger record in the source (so replaying
 * the create there never makes a second task) and gets a copy of it in the target (so its
 * status can be read there).
 */
export async function moveTaskBetween(from: Repositories, to: Repositories, taskId: string): Promise<Task> {
  const task = await from.tasks.get(taskId);
  if (!task) throw new Error('This task no longer exists.');
  const [attachments, comments, ledger] = await Promise.all([
    from.attachments.listForTask(taskId),
    from.comments.listForTask(taskId),
    from.bridge.findByTask(taskId),
  ]);
  const copy: Task = { ...task, seriesId: null, occurrenceDate: null };

  await to.tasks.restoreCopy(copy);
  for (const attachment of attachments) await to.attachments.restoreCopy(attachment);
  for (const comment of comments) await to.comments.restoreCopy(comment);
  if (ledger) await to.bridge.claim({ requestId: ledger.requestId, kind: ledger.kind, payload: ledger.payload, taskId });
  await from.tasks.remove(taskId);
  return copy;
}
