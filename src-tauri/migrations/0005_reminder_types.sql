-- Reminder types the user creates, in addition to the built-in Email, Conversation,
-- Meeting and Other. reminders.type holds either a built-in key or the id of one of
-- these rows.
CREATE TABLE IF NOT EXISTS reminder_types (
  id         TEXT PRIMARY KEY NOT NULL,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
