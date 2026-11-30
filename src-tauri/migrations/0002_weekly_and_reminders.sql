-- Phase 2: weekly planning and reminders.

-- The week (its first day, YYYY-MM-DD) a task belongs to. For dated tasks it is
-- derived from task_date; for unscheduled tasks (task_date IS NULL) it says which
-- week's Unscheduled column the task sits in.
ALTER TABLE tasks ADD COLUMN week_start TEXT;

-- Backfill: Monday of task_date, or of the creation date for unscheduled tasks.
UPDATE tasks
SET week_start = date(task_date, '-' || ((CAST(strftime('%w', task_date) AS INTEGER) + 6) % 7) || ' days')
WHERE task_date IS NOT NULL;

UPDATE tasks
SET week_start = date(created_at, 'localtime', '-' || ((CAST(strftime('%w', created_at, 'localtime') AS INTEGER) + 6) % 7) || ' days')
WHERE task_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_unscheduled ON tasks (week_start) WHERE deleted_at IS NULL AND task_date IS NULL;

-- Reminders and follow-ups. Values of type, repeat_kind and status are validated
-- in src/domain/reminders.ts (no CHECK constraints, so later phases can add values
-- without rebuilding the table).
CREATE TABLE IF NOT EXISTS reminders (
  id              TEXT PRIMARY KEY NOT NULL,
  title           TEXT NOT NULL CHECK (length(trim(title)) > 0),
  type            TEXT NOT NULL DEFAULT 'email',
  notes           TEXT NOT NULL DEFAULT '',
  -- Next date the reminder is due, local YYYY-MM-DD.
  next_due_date   TEXT NOT NULL,
  due_time        TEXT,
  -- 'none' | 'daily' | 'interval'
  repeat_kind     TEXT NOT NULL DEFAULT 'none',
  repeat_interval INTEGER NOT NULL DEFAULT 1 CHECK (repeat_interval >= 1),
  until_replied   INTEGER NOT NULL DEFAULT 0,
  -- 'active' | 'paused' | 'replied' | 'done'
  status          TEXT NOT NULL DEFAULT 'active',
  last_sent_at    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders (next_due_date) WHERE deleted_at IS NULL;
