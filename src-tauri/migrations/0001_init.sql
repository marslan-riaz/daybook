-- Conventions (kept for future cloud sync):
--   * ids are client-generated UUIDs
--   * created_at / updated_at are ISO-8601 UTC timestamps
--   * rows are soft-deleted via deleted_at
--   * task_date is a local calendar date (YYYY-MM-DD); NULL means "this week, unscheduled"

CREATE TABLE IF NOT EXISTS tasks (
  id                TEXT PRIMARY KEY NOT NULL,
  title             TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description       TEXT NOT NULL DEFAULT '',
  notes             TEXT NOT NULL DEFAULT '',
  task_date         TEXT,
  start_time        TEXT,
  estimated_minutes INTEGER NOT NULL DEFAULT 0 CHECK (estimated_minutes >= 0),
  actual_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (actual_minutes >= 0),
  priority          TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  category          TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  completed_at      TEXT,
  sort_order        REAL NOT NULL DEFAULT 0,
  timer_started_at  TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_date ON tasks (task_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status) WHERE deleted_at IS NULL;

-- Image files live on disk under <app data>/attachments/<task_id>/; only the relative path is stored.
CREATE TABLE IF NOT EXISTS task_attachments (
  id          TEXT PRIMARY KEY NOT NULL,
  task_id     TEXT NOT NULL REFERENCES tasks (id),
  file_name   TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_attachments_task ON task_attachments (task_id) WHERE deleted_at IS NULL;

-- One end-of-day note per local date ("where I left off").
CREATE TABLE IF NOT EXISTS daily_notes (
  note_date  TEXT PRIMARY KEY NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
