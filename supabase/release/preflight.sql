-- Read-only. Run before migrating and keep the result: one row per account with pilot tasks.
-- Shows whose tasks exist, so the right account id is used for the cutover.
select p.owner_id, u.email::text as email,
  count(*)::int as tasks,
  (count(*) filter (where p.completed_at is not null))::int as completed,
  (count(*) filter (where p.due_on is null))::int as without_date,
  md5(string_agg(concat_ws('|', p.id, p.title, p.note, p.due_on, extract(epoch from p.completed_at)), E'\n' order by p.id)) as fingerprint
from public.nudge_pilot_tasks p join auth.users u on u.id = p.owner_id
group by p.owner_id, u.email
order by u.email;
