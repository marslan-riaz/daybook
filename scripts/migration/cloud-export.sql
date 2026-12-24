-- Read-only. What the cloud holds, in the form dry-run.mjs --cloud expects: one JSON value.
-- Images are not included, only a checksum of each. Contains task text: keep the result private.
select jsonb_object_agg(w.id, jsonb_build_object(
  'task_series', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'revision'), '[]') from public.nudge_series t where t.workspace_id = w.id),
  'tasks', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'revision'), '[]') from public.nudge_tasks t where t.workspace_id = w.id),
  'task_attachments', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' || jsonb_build_object('image_sha256',
      (select encode(sha256(decode(split_part(f.content, ',', 2), 'base64')), 'hex') from public.nudge_attachment_files f
       where f.workspace_id = t.workspace_id and f.attachment_id = t.id))), '[]') from public.nudge_attachments t where t.workspace_id = w.id),
  'task_comments', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'seq'), '[]') from public.nudge_comments t where t.workspace_id = w.id),
  'agent_runs', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'seq'), '[]') from public.nudge_runs t where t.workspace_id = w.id),
  'daily_notes', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'revision'), '[]') from public.nudge_notes t where t.workspace_id = w.id),
  'reminder_types', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'revision'), '[]') from public.nudge_reminder_types t where t.workspace_id = w.id),
  'reminders', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'revision'), '[]') from public.nudge_reminders t where t.workspace_id = w.id),
  'leaves', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id' - 'revision'), '[]') from public.nudge_leaves t where t.workspace_id = w.id),
  'settings', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id'), '[]') from public.nudge_settings t where t.workspace_id = w.id),
  'bridge_requests', (select coalesce(jsonb_agg(to_jsonb(t) - 'workspace_id'), '[]') from public.nudge_bridge_requests t where t.workspace_id = w.id)
)) as cloud
from nudge_private.workspaces w;
