-- Phase 3: recurring tasks.
--
-- A series holds the repeat rule and the template for new occurrences. Each
-- occurrence is an ordinary row in tasks, linked by series_id, and remembers the
-- date the rule produced (occurrence_date) even after it is moved or deleted.
-- The unique index makes a second copy of the same occurrence impossible; a
-- deleted occurrence keeps its slot, so it is never generated again.

CREATE TABLE IF NOT EXISTS task_series (
  id                TEXT PRIMARY KEY NOT NULL,
  title             TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description       TEXT NOT NULL DEFAULT '',
  notes             TEXT NOT NULL DEFAULT '',
  start_time        TEXT,
  estimated_minutes INTEGER NOT NULL DEFAULT 0 CHECK (estimated_minutes >= 0),
  priority          TEXT NOT NULL DEFAULT 'medium',
  category          TEXT NOT NULL DEFAULT '',
  -- 'daily' | 'weekdays' | 'weekly' | 'days' | 'monthly' | 'interval' (validated in src/domain/recurrence.ts)
  kind              TEXT NOT NULL,
  interval_days     INTEGER NOT NULL DEFAULT 1 CHECK (interval_days >= 1),
  -- ISO weekdays, 1 = Monday ... 7 = Sunday, comma separated. Used by 'weekly' and 'days'.
  weekdays          TEXT NOT NULL DEFAULT '',
  start_date        TEXT NOT NULL,
  -- Last date an occurrence may fall on; NULL = no end.
  end_date          TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);

ALTER TABLE tasks ADD COLUMN series_id TEXT REFERENCES task_series (id);
ALTER TABLE tasks ADD COLUMN occurrence_date TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_occurrence ON tasks (series_id, occurrence_date);
