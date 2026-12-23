-- Task bridge ledger: one row per create request a local assistant sent through the
-- file inbox (src-tauri/src/bridge.rs, src/stores/bridge.ts). The row is written before the
-- task, with the task id it will create, so replaying the same request id returns that task
-- instead of creating a second one, even after a restart. No foreign key: the ledger row
-- deliberately exists before its task.
CREATE TABLE IF NOT EXISTS bridge_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  -- 'create_task' (the only request that changes data)
  kind       TEXT NOT NULL,
  -- The normalized request parameters as canonical JSON; a replay must match exactly.
  payload    TEXT NOT NULL,
  task_id    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bridge_requests_task ON bridge_requests (task_id);
