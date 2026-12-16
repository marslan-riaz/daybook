-- Agent runs on a task. v1 only has simulated "dry runs" (stub agents, no real agent is
-- called). At most one run per task can be in progress: the partial unique index makes a
-- second start fail, so a double click cannot start a duplicate run.
CREATE TABLE IF NOT EXISTS agent_runs (
  id          TEXT PRIMARY KEY NOT NULL,
  task_id     TEXT NOT NULL,
  -- 'dry_run'
  kind        TEXT NOT NULL,
  -- 'running' | 'ready_for_review' | 'needs_input' | 'interrupted'
  status      TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  finished_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_runs_one_running ON agent_runs (task_id) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_agent_runs_task ON agent_runs (task_id, started_at);

-- Comments a run posted (its steps). Set = simulated step, shown with a "Simulated" label.
ALTER TABLE task_comments ADD COLUMN run_id TEXT;
