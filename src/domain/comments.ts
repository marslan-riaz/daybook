import type { TaskComment } from './types';

/** Longest comment body, in characters. */
export const COMMENT_MAX = 4000;

/** Trims a comment and returns the problem with it, or null when it can be posted. */
export function commentProblem(body: string): string | null {
  const text = body.trim();
  if (!text) return 'Write something first.';
  if (text.length > COMMENT_MAX) return `Keep a comment under ${COMMENT_MAX} characters.`;
  return null;
}

/** Shown as the author of comments written in the app. */
export const userAuthorName = (displayName: string) => displayName.trim() || 'You';

/** A comment as the task bridge returns it. */
export const bridgeComment = (c: TaskComment) => ({
  commentId: c.id,
  author: { kind: c.authorKind, name: c.authorName },
  body: c.body,
  /** Posted by a simulated dry run (stub agents), not by a real agent. */
  simulated: c.runId !== null,
  createdAt: c.createdAt,
});
