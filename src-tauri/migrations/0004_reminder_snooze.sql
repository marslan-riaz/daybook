-- Phase 4: snoozing a reminder. Local wall-clock time, YYYY-MM-DDTHH:mm; NULL = not snoozed.
-- Phase 4 also adds the repeat kinds 'weekdays' and 'weekly'; repeat_kind has no CHECK
-- constraint, so that needs no schema change.
ALTER TABLE reminders ADD COLUMN snoozed_until TEXT;
