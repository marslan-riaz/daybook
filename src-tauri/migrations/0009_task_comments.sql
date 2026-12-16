-- Comments on a task: agents (through the task bridge) and the user talk and give feedback.
-- request_id is set for comments posted through the bridge, so a replayed request returns
-- the same comment instead of posting it twice.
CREATE TABLE IF NOT EXISTS task_comments (
  id          TEXT PRIMARY KEY NOT NULL,
  task_id     TEXT NOT NULL REFERENCES tasks (id),
  -- 'agent' | 'user'
  author_kind TEXT NOT NULL CHECK (author_kind IN ('agent', 'user')),
  author_name TEXT NOT NULL,
  body        TEXT NOT NULL,
  request_id  TEXT UNIQUE,
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments (task_id, created_at) WHERE deleted_at IS NULL;
