-- Dedicated Personal pilot only. Does not read or import any desktop data.
begin;

create schema nudge_private;
revoke all on schema nudge_private from public, anon, authenticated;
grant usage on schema nudge_private to authenticated;

create table nudge_private.pilot_members (
  user_id uuid primary key references auth.users(id) on delete cascade
);
revoke all on nudge_private.pilot_members from public, anon, authenticated;

-- Dedicated-project allowlist; newly authenticated accounts have no app access by default.
create function nudge_private.is_pilot_member()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from nudge_private.pilot_members
    where user_id = (select auth.uid())
  );
$$;
revoke all on function nudge_private.is_pilot_member() from public, anon, authenticated;
grant execute on function nudge_private.is_pilot_member() to authenticated;

create table public.nudge_pilot_tasks (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 160 and title = btrim(title)),
  note text not null default '' check (char_length(note) <= 2000),
  due_on date,
  completed_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);
alter table public.nudge_pilot_tasks enable row level security;
revoke all on public.nudge_pilot_tasks from public, anon, authenticated;
grant select on public.nudge_pilot_tasks to authenticated;
create policy owner_read on public.nudge_pilot_tasks for select to authenticated
  using (owner_id = (select auth.uid()) and (select nudge_private.is_pilot_member()));

-- Intentionally no direct write grants or write policies. These small RPCs enforce
-- the role, allowlist, owner and revision and do not accept an owner as input.
create function public.nudge_pilot_access()
returns boolean
language sql stable security invoker set search_path = ''
as $$ select nudge_private.is_pilot_member(); $$;
revoke all on function public.nudge_pilot_access() from public, anon, authenticated;
grant execute on function public.nudge_pilot_access() to authenticated;

create function public.nudge_pilot_create(p_id uuid, p_title text, p_note text, p_due_on date)
returns setof public.nudge_pilot_tasks
language plpgsql security definer set search_path = ''
as $$
declare caller uuid := auth.uid();
begin
  if caller is null or not nudge_private.is_pilot_member() then
    raise exception 'Personal pilot access denied' using errcode = '42501';
  end if;
  insert into public.nudge_pilot_tasks (owner_id, id, title, note, due_on)
  values (caller, p_id, btrim(p_title), p_note, p_due_on)
  on conflict (owner_id, id) do nothing;
  return query select t.* from public.nudge_pilot_tasks t
    where t.owner_id = caller and t.id = p_id;
end;
$$;
revoke all on function public.nudge_pilot_create(uuid, text, text, date) from public, anon, authenticated;
grant execute on function public.nudge_pilot_create(uuid, text, text, date) to authenticated;

create function public.nudge_pilot_update(
  p_id uuid, p_expected_revision integer, p_title text, p_note text, p_due_on date, p_completed boolean
)
returns setof public.nudge_pilot_tasks
language plpgsql security definer set search_path = ''
as $$
declare caller uuid := auth.uid();
begin
  if caller is null or not nudge_private.is_pilot_member() then
    raise exception 'Personal pilot access denied' using errcode = '42501';
  end if;
  -- An empty result means a stale revision or an inaccessible ID.
  return query update public.nudge_pilot_tasks t set
    title = btrim(p_title), note = p_note, due_on = p_due_on,
    completed_at = case when p_completed then coalesce(t.completed_at, now()) else null end,
    updated_at = now(), revision = t.revision + 1
  where t.owner_id = caller and t.id = p_id and t.revision = p_expected_revision
    and p_completed is not null
  returning t.*;
end;
$$;
revoke all on function public.nudge_pilot_update(uuid, integer, text, text, date, boolean)
  from public, anon, authenticated;
grant execute on function public.nudge_pilot_update(uuid, integer, text, text, date, boolean)
  to authenticated;

commit;
