-- Hosted Nudge: every desktop table, per workspace, with access decided here in Postgres.
-- Additive. The pilot tables stay as they are, and nothing is copied from them or from a Mac.
--
-- After applying, name the owner once in the SQL editor (nobody has access before that):
--   insert into nudge_private.app_owner (user_id) values ('<owner Auth user UUID>');
-- The owner then grants and revokes spaces per account from the app (Settings, People and access).
begin;

create schema if not exists nudge_private;
revoke all on schema nudge_private from public, anon, authenticated;
grant usage on schema nudge_private to authenticated;

-- Access ----------------------------------------------------------------------------------

create table nudge_private.app_owner (
  singleton boolean primary key default true check (singleton),
  user_id   uuid not null unique references auth.users (id) on delete cascade
);

create table nudge_private.workspaces (
  id         text primary key check (id ~ '^[a-z][a-z0-9_-]{0,39}$'),
  sort_order integer not null,
  -- Goes up on every change to the workspace's data, so clients can poll cheaply.
  version    bigint not null default 0
);
insert into nudge_private.workspaces (id, sort_order) values ('office', 1), ('personal', 2), ('agents', 3);

create table nudge_private.memberships (
  user_id      uuid not null references auth.users (id) on delete cascade,
  workspace_id text not null references nudge_private.workspaces (id) on delete cascade,
  granted_by   uuid references auth.users (id) on delete set null,
  granted_at   timestamptz not null default now(),
  primary key (user_id, workspace_id)
);
revoke all on nudge_private.app_owner, nudge_private.workspaces, nudge_private.memberships from public, anon, authenticated;

create function nudge_private.is_owner() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from nudge_private.app_owner where user_id = (select auth.uid())); $$;

/* The spaces the caller may read and write: all of them for the owner, else what was granted. */
create function nudge_private.my_workspaces() returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(w.id order by w.sort_order), '{}')
  from nudge_private.workspaces w
  where nudge_private.is_owner()
     or exists (select 1 from nudge_private.memberships m where m.workspace_id = w.id and m.user_id = (select auth.uid()));
$$;

create function nudge_private.require_workspace(p_workspace text) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_workspace is null or not (p_workspace = any (nudge_private.my_workspaces())) then
    raise exception 'You do not have access to this space.' using errcode = '42501';
  end if;
end;
$$;

create function nudge_private.require_owner() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not nudge_private.is_owner() then
    raise exception 'Only the owner can manage access.' using errcode = '42501';
  end if;
end;
$$;

-- Data. Same columns and meaning as src-tauri/migrations. A task keeps its id when it moves to
-- another space (the source keeps a deleted row), so every key includes the workspace. --------

create table public.nudge_series (
  workspace_id      text not null references nudge_private.workspaces (id),
  id                uuid not null,
  title             text not null check (btrim(title) <> ''),
  description       text not null default '',
  notes             text not null default '',
  start_time        text check (start_time ~ '^\d{2}:\d{2}$'),
  estimated_minutes integer not null default 0 check (estimated_minutes >= 0),
  priority          text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  category          text not null default '',
  kind              text not null,
  interval_days     integer not null default 1 check (interval_days >= 1),
  weekdays          text not null default '',
  start_date        date not null,
  end_date          date,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  revision          integer not null default 1,
  primary key (workspace_id, id)
);

create table public.nudge_tasks (
  workspace_id      text not null references nudge_private.workspaces (id),
  id                uuid not null,
  title             text not null check (btrim(title) <> ''),
  description       text not null default '',
  notes             text not null default '',
  task_date         date,
  week_start        date not null,
  start_time        text check (start_time ~ '^\d{2}:\d{2}$'),
  estimated_minutes integer not null default 0 check (estimated_minutes >= 0),
  actual_minutes    integer not null default 0 check (actual_minutes >= 0),
  priority          text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  category          text not null default '',
  status            text not null default 'pending' check (status in ('pending', 'completed')),
  completed_at      timestamptz,
  sort_order        double precision not null default 0,
  timer_started_at  timestamptz,
  series_id         uuid,
  occurrence_date   date,
  source            text not null default 'manual' check (source in ('manual', 'agent')),
  agent_name        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  revision          integer not null default 1,
  primary key (workspace_id, id),
  foreign key (workspace_id, series_id) references public.nudge_series (workspace_id, id),
  -- One copy per series and date, deleted ones included: a deleted copy is never generated again.
  unique (workspace_id, series_id, occurrence_date)
);
create index nudge_tasks_date on public.nudge_tasks (workspace_id, task_date) where deleted_at is null;
create index nudge_tasks_status on public.nudge_tasks (workspace_id, status, completed_at) where deleted_at is null;

create table public.nudge_attachments (
  workspace_id text not null,
  id           uuid not null,
  task_id      uuid not null,
  file_name    text not null,
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  primary key (workspace_id, id),
  foreign key (workspace_id, task_id) references public.nudge_tasks (workspace_id, id)
);
create index nudge_attachments_task on public.nudge_attachments (workspace_id, task_id) where deleted_at is null;

-- Image contents, apart from their records so lists and backups stay small. About 5 MB each.
create table public.nudge_attachment_files (
  workspace_id  text not null references nudge_private.workspaces (id),
  attachment_id uuid not null,
  content       text not null check (content like 'data:image/%' and length(content) <= 7000000),
  primary key (workspace_id, attachment_id)
);

create table public.nudge_comments (
  workspace_id text not null,
  id           uuid not null,
  task_id      uuid not null,
  author_kind  text not null check (author_kind in ('agent', 'user')),
  author_name  text not null,
  body         text not null,
  request_id   text,
  run_id       uuid,
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  seq          bigint generated always as identity,
  primary key (workspace_id, id),
  unique (workspace_id, request_id),
  foreign key (workspace_id, task_id) references public.nudge_tasks (workspace_id, id)
);
create index nudge_comments_task on public.nudge_comments (workspace_id, task_id) where deleted_at is null;

create table public.nudge_runs (
  workspace_id text not null,
  id           uuid not null,
  task_id      uuid not null,
  kind         text not null,
  status       text not null,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  seq          bigint generated always as identity,
  primary key (workspace_id, id),
  foreign key (workspace_id, task_id) references public.nudge_tasks (workspace_id, id)
);
create unique index nudge_runs_one_running on public.nudge_runs (workspace_id, task_id) where status = 'running';

create table public.nudge_notes (
  workspace_id text not null references nudge_private.workspaces (id),
  note_date    date not null,
  note         text not null default '',
  updated_at   timestamptz not null default now(),
  revision     integer not null default 1,
  primary key (workspace_id, note_date)
);

create table public.nudge_reminder_types (
  workspace_id text not null references nudge_private.workspaces (id),
  id           uuid not null,
  name         text not null check (btrim(name) <> ''),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  revision     integer not null default 1,
  primary key (workspace_id, id)
);

create table public.nudge_reminders (
  workspace_id    text not null references nudge_private.workspaces (id),
  id              uuid not null,
  title           text not null check (btrim(title) <> ''),
  -- A built-in key ('email', ...) or the id of a row in nudge_reminder_types.
  type            text not null default 'email',
  notes           text not null default '',
  next_due_date   date not null,
  due_time        text check (due_time ~ '^\d{2}:\d{2}$'),
  repeat_kind     text not null default 'none',
  repeat_interval integer not null default 1 check (repeat_interval >= 1),
  until_replied   boolean not null default false,
  status          text not null default 'active',
  last_sent_at    timestamptz,
  -- Local wall-clock time, YYYY-MM-DDTHH:mm.
  snoozed_until   text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  revision        integer not null default 1,
  primary key (workspace_id, id)
);

create table public.nudge_leaves (
  workspace_id text not null references nudge_private.workspaces (id),
  id           uuid not null,
  start_date   date not null,
  end_date     date not null check (end_date >= start_date),
  kind         text not null default 'annual',
  note         text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  revision     integer not null default 1,
  primary key (workspace_id, id)
);

create table public.nudge_settings (
  workspace_id text not null references nudge_private.workspaces (id),
  key          text not null,
  value        text not null,
  primary key (workspace_id, key)
);

-- The task bridge's ledger. No agent is connected to the hosted app yet; this keeps the record
-- of a bridge-made task when it is moved.
create table public.nudge_bridge_requests (
  workspace_id text not null references nudge_private.workspaces (id),
  request_id   text not null,
  kind         text not null,
  payload      text not null,
  task_id      uuid not null,
  created_at   timestamptz not null default now(),
  primary key (workspace_id, request_id)
);

-- Theme, name, formats and the last open space belong to the person, not to a workspace.
create table public.nudge_user_settings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key     text not null,
  value   text not null,
  primary key (user_id, key)
);

-- Server-side bookkeeping --------------------------------------------------------------------

create function nudge_private.touch() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.workspace_id <> old.workspace_id then
    raise exception 'A row cannot change space.' using errcode = '42501';
  end if;
  new.updated_at := now();
  new.revision := old.revision + 1;
  return new;
end;
$$;

create function nudge_private.bump() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update nudge_private.workspaces w set version = w.version + 1
  where w.id in (select distinct c.workspace_id from changed c);
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['nudge_series', 'nudge_tasks', 'nudge_notes', 'nudge_reminder_types', 'nudge_reminders', 'nudge_leaves'] loop
    execute format('create trigger touch before update on public.%I for each row execute function nudge_private.touch()', t);
  end loop;

  foreach t in array array['nudge_series', 'nudge_tasks', 'nudge_attachments', 'nudge_attachment_files', 'nudge_comments', 'nudge_runs',
    'nudge_notes', 'nudge_reminder_types', 'nudge_reminders', 'nudge_leaves', 'nudge_settings', 'nudge_bridge_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    -- No delete: rows are soft-deleted, and the two hard deletes go through functions below.
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format($p$create policy member on public.%I for all to authenticated
      using (workspace_id = any ((select nudge_private.my_workspaces())::text[]))
      with check (workspace_id = any ((select nudge_private.my_workspaces())::text[]))$p$, t);
    execute format('create trigger bump_insert after insert on public.%I referencing new table as changed for each statement execute function nudge_private.bump()', t);
    execute format('create trigger bump_update after update on public.%I referencing new table as changed for each statement execute function nudge_private.bump()', t);
    execute format('create trigger bump_delete after delete on public.%I referencing old table as changed for each statement execute function nudge_private.bump()', t);
  end loop;
end;
$$;

alter table public.nudge_user_settings enable row level security;
revoke all on public.nudge_user_settings from public, anon, authenticated;
grant select, insert, update on public.nudge_user_settings to authenticated;
create policy own on public.nudge_user_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Functions the app calls ----------------------------------------------------------------------

/* What the caller can open, and each space's change counter. Polled by the app. */
create function public.nudge_sync() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'isOwner', nudge_private.is_owner(),
    'workspaces', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'version', w.version) order by w.sort_order)
      from nudge_private.workspaces w where w.id = any (nudge_private.my_workspaces())
    ), '[]'::jsonb));
$$;

create function public.nudge_access_list()
returns table (user_id uuid, email text, is_owner boolean, workspaces text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nudge_private.require_owner();
  return query
    select u.id, u.email::text, o.user_id is not null,
      coalesce((select array_agg(w.id order by w.sort_order) from nudge_private.workspaces w
        where o.user_id is not null
          or exists (select 1 from nudge_private.memberships m where m.user_id = u.id and m.workspace_id = w.id)), '{}')
    from auth.users u left join nudge_private.app_owner o on o.user_id = u.id
    order by o.user_id is null, u.email;
end;
$$;

create function public.nudge_access_set(p_user uuid, p_workspace text, p_granted boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform nudge_private.require_owner();
  if exists (select 1 from nudge_private.app_owner o where o.user_id = p_user) then
    raise exception 'The owner always has every space.' using errcode = '22023';
  end if;
  if p_granted is null then
    raise exception 'Say whether to grant or revoke.' using errcode = '22023';
  elsif p_granted then
    insert into nudge_private.memberships (user_id, workspace_id, granted_by)
    values (p_user, p_workspace, auth.uid()) on conflict do nothing;
  else
    delete from nudge_private.memberships m where m.user_id = p_user and m.workspace_id = p_workspace;
  end if;
end;
$$;

/* Literal text match, so %, _ and * in a search mean themselves. Runs under the caller's row rules. */
create function public.nudge_search_tasks(p_workspace text, p_text text, p_limit integer)
returns setof public.nudge_tasks
language sql stable security invoker set search_path = ''
as $$
  select t.* from public.nudge_tasks t
  where t.workspace_id = p_workspace and t.deleted_at is null
    and (strpos(lower(t.title), lower(p_text)) > 0 or strpos(lower(t.description), lower(p_text)) > 0
      or strpos(lower(t.notes), lower(p_text)) > 0 or strpos(lower(t.category), lower(p_text)) > 0)
  order by coalesce(t.task_date, t.week_start) desc, t.created_at desc
  limit greatest(0, least(p_limit, 500));
$$;

/* Removes a generated copy nobody touched; see TaskRepository.discardGenerated. */
create function public.nudge_discard_generated(p_workspace text, p_id uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform nudge_private.require_workspace(p_workspace);
  delete from public.nudge_tasks t
  where t.workspace_id = p_workspace and t.id = p_id and t.series_id is not null and t.status = 'pending'
    and t.actual_minutes = 0 and t.timer_started_at is null and t.updated_at = t.created_at and t.deleted_at is null
    and not exists (select 1 from public.nudge_attachments a where a.workspace_id = p_workspace and a.task_id = p_id)
    and not exists (select 1 from public.nudge_comments c where c.workspace_id = p_workspace and c.task_id = p_id)
    and not exists (select 1 from public.nudge_runs r where r.workspace_id = p_workspace and r.task_id = p_id);
  return found;
end;
$$;

/* Restores a backup into one space, all or nothing. Images are kept for records that come back. */
create function public.nudge_replace_workspace(p_workspace text, p_data jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform nudge_private.require_workspace(p_workspace);
  delete from public.nudge_runs where workspace_id = p_workspace;
  delete from public.nudge_comments where workspace_id = p_workspace;
  delete from public.nudge_attachments where workspace_id = p_workspace;
  delete from public.nudge_tasks where workspace_id = p_workspace;
  delete from public.nudge_series where workspace_id = p_workspace;
  delete from public.nudge_reminders where workspace_id = p_workspace;
  delete from public.nudge_reminder_types where workspace_id = p_workspace;
  delete from public.nudge_notes where workspace_id = p_workspace;
  delete from public.nudge_leaves where workspace_id = p_workspace;
  delete from public.nudge_settings where workspace_id = p_workspace;

  insert into public.nudge_series (workspace_id, id, title, description, notes, start_time, estimated_minutes, priority, category,
      kind, interval_days, weekdays, start_date, end_date, created_at, updated_at, deleted_at)
    select p_workspace, r.id, r.title, r.description, r.notes, r.start_time, r.estimated_minutes, r.priority, r.category,
      r.kind, r.interval_days, r.weekdays, r.start_date, r.end_date, r.created_at, r.updated_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_series, p_data -> 'series') r;
  insert into public.nudge_tasks (workspace_id, id, title, description, notes, task_date, week_start, start_time, estimated_minutes,
      actual_minutes, priority, category, status, completed_at, sort_order, timer_started_at, series_id, occurrence_date, source,
      agent_name, created_at, updated_at, deleted_at)
    select p_workspace, r.id, r.title, r.description, r.notes, r.task_date, r.week_start, r.start_time, r.estimated_minutes,
      r.actual_minutes, r.priority, r.category, r.status, r.completed_at, r.sort_order, r.timer_started_at, r.series_id, r.occurrence_date, r.source,
      r.agent_name, r.created_at, r.updated_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_tasks, p_data -> 'tasks') r;
  insert into public.nudge_attachments (workspace_id, id, task_id, file_name, created_at, deleted_at)
    select p_workspace, r.id, r.task_id, r.file_name, r.created_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_attachments, p_data -> 'attachments') r;
  insert into public.nudge_comments (workspace_id, id, task_id, author_kind, author_name, body, request_id, run_id, created_at, deleted_at)
    select p_workspace, r.id, r.task_id, r.author_kind, r.author_name, r.body, r.request_id, r.run_id, r.created_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_comments, p_data -> 'comments') r;
  insert into public.nudge_notes (workspace_id, note_date, note, updated_at)
    select p_workspace, r.note_date, r.note, r.updated_at
    from jsonb_populate_recordset(null::public.nudge_notes, p_data -> 'notes') r;
  insert into public.nudge_reminder_types (workspace_id, id, name, created_at, updated_at, deleted_at)
    select p_workspace, r.id, r.name, r.created_at, r.updated_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_reminder_types, p_data -> 'reminderTypes') r;
  insert into public.nudge_reminders (workspace_id, id, title, type, notes, next_due_date, due_time, repeat_kind, repeat_interval,
      until_replied, status, last_sent_at, snoozed_until, created_at, updated_at, deleted_at)
    select p_workspace, r.id, r.title, r.type, r.notes, r.next_due_date, r.due_time, r.repeat_kind, r.repeat_interval,
      r.until_replied, r.status, r.last_sent_at, r.snoozed_until, r.created_at, r.updated_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_reminders, p_data -> 'reminders') r;
  insert into public.nudge_leaves (workspace_id, id, start_date, end_date, kind, note, created_at, updated_at, deleted_at)
    select p_workspace, r.id, r.start_date, r.end_date, r.kind, r.note, r.created_at, r.updated_at, r.deleted_at
    from jsonb_populate_recordset(null::public.nudge_leaves, p_data -> 'leaves') r;
  insert into public.nudge_settings (workspace_id, key, value)
    select p_workspace, r.key, r.value from jsonb_populate_recordset(null::public.nudge_settings, p_data -> 'settings') r;
end;
$$;

-- Nothing here is callable while signed out.
revoke all on all functions in schema nudge_private from public, anon;
revoke all on function public.nudge_sync(), public.nudge_access_list(), public.nudge_access_set(uuid, text, boolean),
  public.nudge_search_tasks(text, text, integer), public.nudge_discard_generated(text, uuid),
  public.nudge_replace_workspace(text, jsonb) from public, anon, authenticated;
grant execute on function nudge_private.is_owner(), nudge_private.my_workspaces() to authenticated;
grant execute on function public.nudge_sync(), public.nudge_access_list(), public.nudge_access_set(uuid, text, boolean),
  public.nudge_search_tasks(text, text, integer), public.nudge_discard_generated(text, uuid),
  public.nudge_replace_workspace(text, jsonb) to authenticated;

commit;
