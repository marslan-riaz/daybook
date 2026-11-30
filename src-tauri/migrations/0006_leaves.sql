-- Leave (time off): inclusive local date ranges. Notifications pause on these days.
CREATE TABLE IF NOT EXISTS leaves (
  id         TEXT PRIMARY KEY NOT NULL,
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL CHECK (end_date >= start_date),
  -- 'annual' | 'sick' | 'holiday' | 'other' (validated in src/domain/workCalendar.ts)
  kind       TEXT NOT NULL DEFAULT 'annual',
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_leaves_dates ON leaves (start_date, end_date) WHERE deleted_at IS NULL;
