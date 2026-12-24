-- Disposable cloud-test stack ONLY. Never install as a migration.
-- One fixed simulation, no caller-provided comment text or verifier verdict.
begin;
create table nudge_private.fixture_cycles (
  request uuid primary key references nudge_private.runner_jobs(request_id),
  run uuid unique not null default gen_random_uuid(),
  delivered boolean not null default false
);
revoke all on nudge_private.fixture_cycles from public, anon, authenticated;

create function public.fixture_cycle(p_request uuid, p_task uuid, p_lease uuid, p_events jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  j nudge_private.runner_jobs%rowtype;
  f nudge_private.fixture_cycles%rowtype;
  initial constant text := '11329de575ed9fd1453df1b3c6e05ca5abf98417';
  corrected constant text := '701ca7dd46039735abf00db2aaa85ee6064f88a3';
  expected jsonb;
  e jsonb;
  i integer := 0;
  label text;
  key text;
begin
  -- Same task -> grant -> job lock order as nudge_runner_begin.
  perform 1 from public.nudge_tasks where workspace_id='agents' and id=p_task for no key update;
  perform 1 from nudge_private.runner_grants where user_id=auth.uid() and workspace_id='agents' for update;
  select * into j from nudge_private.runner_jobs where request_id=p_request and task_id=p_task
    and workspace_id='agents' and runner_id=auth.uid() and lease_token=p_lease
    and project='synthetic-cycle' and profile='fix_passes' and revision=initial for update;
  if not found or j.lease_until is null or j.lease_until<=clock_timestamp()
    or not nudge_private.runner_authorized(auth.uid(),'agents')
    or not nudge_private.runner_approval_current('agents',p_task,j.task_revision,j.approved_by)
  then raise exception 'Invalid fixture claim' using errcode='42501'; end if;

  select * into f from nudge_private.fixture_cycles where request=p_request for update;
  if not found then
    if p_events is not null or j.status<>'running' or j.started_at is not null then
      raise exception 'Missing fixture start';
    end if;
    if (public.nudge_runner_begin(p_request,p_lease,30)->>'permitted') is distinct from 'true'
    then raise exception 'Start refused'; end if;
    insert into nudge_private.fixture_cycles(request) values(p_request) returning * into f;
    return jsonb_build_object('mode','start','run',f.run);
  end if;
  if j.started_at is null or (not f.delivered and j.status<>'running')
    or (f.delivered and j.status<>'blocked') then raise exception 'Inactive fixture'; end if;
  if p_events is null then return jsonb_build_object('mode','recover','run',f.run); end if;

  select jsonb_agg(jsonb_build_object('ticketId','fixture-'||p_task,'runId','fixture-'||f.run,
    'attempt',a,'role',r,'stage',s,'revision',rev,'outcome',o,'evidence',proof) order by n)
  into expected from (values
    (1,0,'developer','build',initial,'proposed','Propose return value 41'),
    (2,0,'qa','test',initial,'failed','Expected 42, observed 41'),
    (3,1,'developer','fix',corrected,'proposed','Correct return value to 42'),
    (4,1,'qa','retest',corrected,'verified','Expected 42, observed 42'),
    (5,1,'coordinator','handoff',corrected,'ready_for_review','Human review required')
  ) as sequence(n,a,r,s,rev,o,proof);
  if octet_length(p_events::text)>4096 or p_events is distinct from expected then
    raise exception 'Wrong synthetic transcript';
  end if;

  -- Atomic batch. The existing runner-result namespace protects comments from member edits.
  for e in select value from jsonb_array_elements(expected) loop
    i := i+1;
    key := 'runner-result:fixture:'||p_request||':'||i;
    label := format('[SYNTHETIC %s/5] %s %s %s | candidate %s | %s | run %s',
      i,e->>'role',e->>'stage',e->>'outcome',e->>'revision',e->>'evidence',f.run);
    if f.delivered then
      if not exists(select 1 from public.nudge_comments where workspace_id='agents'
        and task_id=p_task and request_id=key and body=label and deleted_at is null
        and author_kind='agent' and author_name='Synthetic cycle')
      then raise exception 'Missing or altered delivery'; end if;
    else
      insert into public.nudge_comments(workspace_id,id,task_id,author_kind,author_name,body,request_id,created_at)
      values('agents',gen_random_uuid(),p_task,'agent','Synthetic cycle',label,key,clock_timestamp());
    end if;
  end loop;
  if not f.delivered then
    update nudge_private.fixture_cycles set delivered=true where request=p_request;
    -- Release the queue slot without asserting that a real revision was verified.
    update nudge_private.runner_jobs set status='blocked',finished_at=clock_timestamp(),
      evidence='{"reason":"Synthetic only. No project verification."}' where request_id=p_request;
  end if;
  return jsonb_build_object('ticket',p_task,'run',f.run,'count',i,'replayed',f.delivered);
end;
$$;
revoke all on function public.fixture_cycle(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.fixture_cycle(uuid,uuid,uuid,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
