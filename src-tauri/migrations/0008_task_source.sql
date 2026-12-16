-- Where a task came from: typed in the app ('manual', every existing task) or created by an
-- agent through the task bridge ('agent', with the agent's name, e.g. "Claude").
ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'agent'));
ALTER TABLE tasks ADD COLUMN agent_name TEXT;
