export type Draft = { title: string; note: string; dueOn: string };
export type PilotTask = Draft & { id: string; completed: boolean; revision: number };
export const emptyDraft: Draft = { title: '', note: '', dueOn: '' };

export class PilotConflict extends Error {}
export class PilotInputError extends Error {}

export function validateDraft(draft: Draft) {
  const title = draft.title.trim();
  if (!title || [...title].length > 160) {
    throw new PilotInputError('Enter a task title up to 160 characters.');
  }
  if ([...draft.note].length > 2_000) {
    throw new PilotInputError('Keep the note to 2,000 characters or less.');
  }
  if (draft.dueOn) {
    if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(draft.dueOn)) throw new PilotInputError('Choose a valid due date.');
    const date = new Date(`${draft.dueOn}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== draft.dueOn) {
      throw new PilotInputError('Choose a valid due date.');
    }
  }
  return { title, note: draft.note, dueOn: draft.dueOn || null };
}

/** Unchanged create retries reuse the same key; editing a failed draft starts a new request. */
export function createIntent(
  previous: { id: string; signature: string } | undefined,
  draft: ReturnType<typeof validateDraft>,
  uuid: () => string,
) {
  const signature = JSON.stringify(draft);
  return previous?.signature === signature ? previous : { id: uuid(), signature };
}

export function mapTask(row: {
  id: string;
  title: string;
  note: string;
  due_on: string | null;
  completed_at: string | null;
  revision: number;
}): PilotTask {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    dueOn: row.due_on ?? '',
    completed: Boolean(row.completed_at),
    revision: row.revision,
  };
}

export type DayFilter = 'all' | 'pending' | 'completed';

const byFilter = (filter: DayFilter) => (task: PilotTask) =>
  filter === 'all' || (filter === 'completed') === task.completed;

/**
 * What the hosted Daily Tasks screen shows for one day: that day's tasks, the overdue block
 * (only when looking at today) and tasks with no date, which would otherwise be on no day.
 * The list arrives newest first and keeps that order.
 */
export function dayView(tasks: PilotTask[], date: string, today: string, filter: DayFilter) {
  const day = tasks.filter((task) => task.dueOn === date);
  const completed = day.filter((task) => task.completed).length;
  return {
    total: day.length,
    completed,
    percent: day.length === 0 ? 0 : Math.round((completed / day.length) * 100),
    day: day.filter(byFilter(filter)),
    overdue: date === today ? tasks.filter((task) => !task.completed && task.dueOn !== '' && task.dueOn < today) : [],
    undated: tasks.filter((task) => task.dueOn === '').filter(byFilter(filter)),
  };
}

/** The editable part of a task, for starting an edit from the server's copy. */
export const draftOf = (task: PilotTask): Draft => ({ title: task.title, note: task.note, dueOn: task.dueOn });
