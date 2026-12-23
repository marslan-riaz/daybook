-- Read-only. Run right after the cutover, before anyone uses the new app.
-- `ok` must be true in every row. The fingerprint is computed as in preflight.sql: compare the two.
with owner as (select user_id from nudge_private.app_owner),
pilot as (select p.* from public.nudge_pilot_tasks p join owner o on o.user_id = p.owner_id),
carried as (
  select t.* from public.nudge_tasks t
  join nudge_private.pilot_imports i on i.task_id = t.id
  join owner o on o.user_id = i.owner_id
  where t.workspace_id = 'personal' and t.deleted_at is null
)
select 'every pilot task is in Personal with the same id, text, date and completion' as check,
  not exists (
    select 1 from pilot p left join carried t on t.id = p.id
    where t.id is null or t.title <> p.title or t.notes <> p.note or t.task_date is distinct from p.due_on
      or t.completed_at is distinct from p.completed_at or (t.status = 'completed') <> (p.completed_at is not null)
      or t.created_at <> p.created_at
  ) as ok,
  (select count(*) || ' tasks, ' || count(*) filter (where status = 'completed') || ' completed' from carried) as detail
union all
select 'fingerprint matches the pilot table',
  (select md5(string_agg(concat_ws('|', id, title, note, due_on, extract(epoch from completed_at)), E'\n' order by id)) from pilot)
    is not distinct from
  (select md5(string_agg(concat_ws('|', id, title, notes, task_date, extract(epoch from completed_at)), E'\n' order by id)) from carried),
  (select md5(string_agg(concat_ws('|', id, title, notes, task_date, extract(epoch from completed_at)), E'\n' order by id)) from carried)
union all
select 'exactly one owner', (select count(*) from owner) = 1, (select u.email::text from auth.users u join owner o on o.user_id = u.id)
union all
select 'nobody else has access yet', not exists (select 1 from nudge_private.memberships),
  (select count(*) || ' grants' from nudge_private.memberships)
union all
select 'the previous web build can no longer save',
  not has_function_privilege('authenticated', 'public.nudge_pilot_create(uuid,text,text,date)', 'execute')
  and not has_function_privilege('authenticated', 'public.nudge_pilot_update(uuid,integer,text,text,date,boolean)', 'execute'), null
union all
select 'row rules are on for every Nudge table',
  not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'nudge\_%' and not c.relrowsecurity), null
union all
select 'signed-out visitors can touch no Nudge table or function',
  not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'nudge\_%'
    and has_table_privilege('anon', c.oid, 'select, insert, update, delete'))
  and not exists (select 1 from pg_proc f where f.pronamespace = 'public'::regnamespace and f.proname like 'nudge\_%'
    and has_function_privilege('anon', f.oid, 'execute')), null;
