-- Moves the hosted pilot's tasks into the Personal space, and lets that be undone.
-- Applying this file changes no data. The operator runs, in the SQL editor:
--   select nudge_private.cutover('<owner Auth user UUID>');   -- see docs/RELEASE.md
--   select nudge_private.cutover_undo();                      -- back to the previous web build
-- The pilot table is only ever read here, so the original rows stay as they were.
begin;

-- Which pilot tasks were carried over, and the revision of both copies at that moment.
create table nudge_private.pilot_imports (
  owner_id       uuid not null,
  task_id        uuid not null,
  pilot_revision integer not null,
  task_revision  integer not null,
  imported_at    timestamptz not null default now(),
  primary key (owner_id, task_id)
);
revoke all on nudge_private.pilot_imports from public, anon, authenticated;

/*
 * One transaction: names the owner, stops writes from the previous web build, and copies the
 * owner's pilot tasks into Personal with the same id, text, due date, completion and timestamps.
 * Safe to run again: a task already carried over is updated only if it changed in the pilot and
 * not in the new app. When both changed, the new app's copy stays and the id is reported.
 * Other pilot members' tasks are private to them, so they are counted but never put in a shared space.
 */
create function nudge_private.cutover(p_owner uuid) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_added integer;
  v_updated integer;
  v_conflicts jsonb;
  v_clash uuid;
  v_others integer;
begin
  if p_owner is null or not exists (select 1 from auth.users u where u.id = p_owner) then
    raise exception 'No account has this id. Nothing was changed.';
  end if;
  insert into nudge_private.app_owner (user_id) values (p_owner) on conflict do nothing;
  if not exists (select 1 from nudge_private.app_owner o where o.user_id = p_owner) then
    raise exception 'Another account is already the owner. Nothing was changed.';
  end if;

  -- Waits for saves in progress, then refuses new ones. Reading stays possible.
  lock table public.nudge_pilot_tasks in share row exclusive mode;
  revoke execute on function public.nudge_pilot_create(uuid, text, text, date) from authenticated;
  revoke execute on function public.nudge_pilot_update(uuid, integer, text, text, date, boolean) from authenticated;

  select t.id into v_clash
  from public.nudge_pilot_tasks p join public.nudge_tasks t on t.workspace_id = 'personal' and t.id = p.id
  where p.owner_id = p_owner
    and not exists (select 1 from nudge_private.pilot_imports i where i.owner_id = p_owner and i.task_id = p.id)
  limit 1;
  if v_clash is not null then
    raise exception 'Personal already has a different task with id %. Nothing was changed.', v_clash;
  end if;

  select coalesce(jsonb_agg(p.id order by p.id), '[]') into v_conflicts
  from public.nudge_pilot_tasks p
  join nudge_private.pilot_imports i on i.owner_id = p.owner_id and i.task_id = p.id
  left join public.nudge_tasks t on t.workspace_id = 'personal' and t.id = p.id
  where p.owner_id = p_owner and p.revision > i.pilot_revision and t.revision is distinct from i.task_revision;

  -- Carried over before, then changed only in the pilot (after an undo).
  with changed as (
    update public.nudge_tasks t set
      title = p.title, notes = p.note, task_date = p.due_on,
      week_start = case when p.due_on is null then t.week_start else date_trunc('week', p.due_on)::date end,
      status = case when p.completed_at is null then 'pending' else 'completed' end,
      completed_at = p.completed_at
    from public.nudge_pilot_tasks p
    join nudge_private.pilot_imports i on i.owner_id = p.owner_id and i.task_id = p.id
    where p.owner_id = p_owner and t.workspace_id = 'personal' and t.id = p.id
      and p.revision > i.pilot_revision and t.revision = i.task_revision
    returning t.id, t.revision, p.revision as pilot_revision
  )
  update nudge_private.pilot_imports i
  set pilot_revision = c.pilot_revision, task_revision = c.revision, imported_at = now()
  from changed c where i.owner_id = p_owner and i.task_id = c.id;
  get diagnostics v_updated = row_count;

  with added as (
    insert into public.nudge_tasks (workspace_id, id, title, notes, task_date, week_start, status, completed_at, sort_order, created_at, updated_at)
    select 'personal', p.id, p.title, p.note, p.due_on,
      -- No date: the week it was finished or written. Earlier unfinished weeks show on this week's board.
      date_trunc('week', coalesce(p.due_on::timestamp, coalesce(p.completed_at, p.created_at) at time zone 'UTC'))::date,
      case when p.completed_at is null then 'pending' else 'completed' end,
      p.completed_at, floor(extract(epoch from p.created_at) * 1000), p.created_at, p.updated_at
    from public.nudge_pilot_tasks p
    where p.owner_id = p_owner
      and not exists (select 1 from nudge_private.pilot_imports i where i.owner_id = p_owner and i.task_id = p.id)
    returning id, revision
  )
  insert into nudge_private.pilot_imports (owner_id, task_id, pilot_revision, task_revision)
  select p_owner, a.id, p.revision, a.revision
  from added a join public.nudge_pilot_tasks p on p.owner_id = p_owner and p.id = a.id;
  get diagnostics v_added = row_count;

  select count(*) into v_others from public.nudge_pilot_tasks p where p.owner_id <> p_owner;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'keptNewerInApp', v_conflicts, 'otherMembersTasksNotCarried', v_others);
end;
$$;

/*
 * Lets the previous web build save again. Its tasks are as they were at the cutover; anything done
 * in the new app since stays in the new tables and is there again after the next cutover.
 */
create function nudge_private.cutover_undo() returns void
language sql set search_path = ''
as $$
  grant execute on function public.nudge_pilot_create(uuid, text, text, date) to authenticated;
  grant execute on function public.nudge_pilot_update(uuid, integer, text, text, date, boolean) to authenticated;
$$;

-- Operator only.
revoke all on function nudge_private.cutover(uuid), nudge_private.cutover_undo() from public, anon, authenticated;

-- Restoring a backup permanently replaces a whole space, for everyone in it, so it is the owner's
-- alone. The function itself is unchanged; this puts the check in front of it.
alter function public.nudge_replace_workspace(text, jsonb) set schema nudge_private;
revoke all on function nudge_private.nudge_replace_workspace(text, jsonb) from public, anon, authenticated;
create function public.nudge_replace_workspace(p_workspace text, p_data jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not nudge_private.is_owner() then
    raise exception 'Only the owner can restore a backup.' using errcode = '42501';
  end if;
  perform nudge_private.nudge_replace_workspace(p_workspace, p_data);
end;
$$;
revoke all on function public.nudge_replace_workspace(text, jsonb) from public, anon, authenticated;
grant execute on function public.nudge_replace_workspace(text, jsonb) to authenticated;

commit;
