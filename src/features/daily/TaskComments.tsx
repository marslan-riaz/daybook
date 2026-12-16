import { Bot, Send, Trash2, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NotesText } from '@/components/NotesText';
import { Button } from '@/components/ui/button';
import { getRepositories } from '@/data';
import { COMMENT_MAX } from '@/domain/comments';
import { formatDayTime } from '@/domain/time';
import type { TaskComment } from '@/domain/types';
import { cn } from '@/lib/utils';
import { useTaskStore } from '@/stores/taskStore';

/**
 * Comments on a task: agents post through the task bridge (`add_comment`), the user writes
 * here. Reloads whenever anything changes (`version`), so an agent's comment shows up while
 * the pop-up is open.
 */
export function TaskComments({ taskId }: { taskId: string }) {
  const version = useTaskStore((s) => s.version);
  const addComment = useTaskStore((s) => s.addComment);
  const removeComment = useTaskStore((s) => s.removeComment);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getRepositories()
      .then((repos) => repos.comments.listForTask(taskId))
      .then((list) => !cancelled && setComments(list))
      .catch((error) => console.error('Could not load comments', error));
    return () => {
      cancelled = true;
    };
  }, [taskId, version]);

  const post = async () => {
    setPosting(true);
    if (await addComment(taskId, draft)) setDraft('');
    setPosting(false);
  };

  return (
    <section aria-labelledby={`comments-${taskId}`} className="flex flex-col gap-2.5">
      <span id={`comments-${taskId}`} className="text-[13px] text-muted">
        Comments{comments.length > 0 ? ` (${comments.length})` : ''}
      </span>

      {comments.length > 0 ? (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {comments.map((c) => {
            const agent = c.authorKind === 'agent';
            const Icon = agent ? Bot : UserRound;
            return (
              <li
                key={c.id}
                className={cn(
                  'group flex flex-col gap-1 rounded-[8px] px-3 py-2.5',
                  c.runId ? 'border border-dashed border-line-strong bg-transparent' : agent ? 'bg-med-bg/60' : 'bg-raised',
                )}
              >
                <div className="flex items-center gap-2 text-[12.5px]">
                  <Icon size={13} strokeWidth={2} className={agent ? 'text-med' : 'text-muted'} aria-hidden="true" />
                  <span className={cn('font-semibold', agent ? 'text-med' : 'text-text')}>{c.authorName}</span>
                  {c.runId ? (
                    <span className="rounded-[5px] bg-warn-bg px-1.5 py-px text-[11px] font-medium text-warn">Simulated</span>
                  ) : agent ? (
                    <span className="text-muted">agent</span>
                  ) : null}
                  <time dateTime={c.createdAt} className="ml-auto font-mono text-[11.5px] text-muted tabular-nums">
                    {formatDayTime(new Date(c.createdAt))}
                  </time>
                  {confirmDelete === c.id ? (
                    <span className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                        Keep
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void removeComment(c.id).then(() => setConfirmDelete(null))}>
                        Delete
                      </Button>
                    </span>
                  ) : (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Delete comment by ${c.authorName}`}
                      title="Delete comment"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => setConfirmDelete(c.id)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </Button>
                  )}
                </div>
                <NotesText text={c.body} className="text-[14px] whitespace-pre-wrap" />
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="m-0 text-[13px] text-muted">No comments yet. Agents can post here through the task bridge.</p>
      )}

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void post();
        }}
      >
        <label className="sr-only" htmlFor={`comment-draft-${taskId}`}>
          Add a comment
        </label>
        <textarea
          id={`comment-draft-${taskId}`}
          value={draft}
          maxLength={COMMENT_MAX}
          rows={2}
          placeholder="Reply to the agents or leave feedback"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // ⌘↩ / Ctrl+↩ posts.
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void post();
            }
          }}
          className="min-h-[60px] w-full resize-y rounded-[7px] border border-line bg-panel px-3 py-2 text-[14px] text-text placeholder:text-muted focus-visible:border-line-strong"
        />
        <div className="flex justify-end">
          <Button type="submit" size="sm" variant="primary" disabled={posting || !draft.trim()}>
            <Send size={13} aria-hidden="true" />
            Post comment
          </Button>
        </div>
      </form>
    </section>
  );
}
