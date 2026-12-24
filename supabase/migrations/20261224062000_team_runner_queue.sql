-- Additive Nudge Team queue. Review and test before applying to a real project.
--
-- Lock order, the same everywhere, so that validation and the write it protects are one step:
--   task row -> runner_grants row -> runner_jobs row -> comment insert (which bumps the workspace row)
-- The runner_grants row is the runner's mutex: every change to its registration or memberships takes
-- it before cancelling work, and claim/begin/finish/approve hold it until they commit.
-- Every check after a lock is its own statement, so it sees what the previous holder committed.
--
-- SQLSTATE NR001 means "this receipt will never be accepted". Workers keep a receipt for a later
-- attempt after any other failure, and never run the checks again.
begin;
create table nudge_private.runner_grants (
 user_id uuid not null references auth.users(id) on delete cascade,
 workspace_id text not null references nudge_private.workspaces(id),
 primary key(user_id,workspace_id)
);
create table nudge_private.runner_jobs (
 request_id uuid primary key,
 workspace_id text not null references nudge_private.workspaces(id),
 task_id uuid not null,
 task_revision integer not null,
 -- Deleting an account keeps the history without the name, and cancels its unfinished work.
 runner_id uuid references auth.users(id) on delete set null,
 project text not null check(project ~ '^[A-Za-z0-9_-]{1,80}$'),
 revision text not null check(revision ~ '^[0-9a-f]{40}$'),
 profile text not null check(profile ~ '^[A-Za-z0-9_-]{1,80}$'),
 status text not null default 'queued' check(status in ('queued','running','verified','failed','blocked','cancelled')),
 approved_by uuid references auth.users(id) on delete set null,
 approved_at timestamptz not null default now(),
 claimed_at timestamptz, lease_until timestamptz, lease_token uuid,
 -- Set once, just before the first command. A job that has started is never started again.
 started_at timestamptz,
 finished_at timestamptz, evidence jsonb,
 -- What the worker sent, so a repeated delivery is recognised even when the outcome was downgraded.
 submission jsonb,
 check(status not in ('queued','running') or (runner_id is not null and approved_by is not null))
);
create unique index runner_one_active_per_ticket on nudge_private.runner_jobs(workspace_id,task_id)
 where status in ('queued','running');
create index runner_jobs_task on nudge_private.runner_jobs(workspace_id,task_id,approved_at desc);
create index runner_jobs_runner on nudge_private.runner_jobs(runner_id) where status in ('queued','running');
revoke all on nudge_private.runner_grants,nudge_private.runner_jobs from public,anon,authenticated;

-- Shared rules -------------------------------------------------------------------------------

/* Registered, still in the space, and in no other space. Take the runner_grants lock first. */
create function nudge_private.runner_authorized(p_user uuid,p_workspace text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from nudge_private.runner_grants g join nudge_private.memberships m using(user_id,workspace_id)
  where g.user_id=p_user and g.workspace_id=p_workspace
  and not exists(select 1 from nudge_private.memberships others where others.user_id=p_user and others.workspace_id<>p_workspace))
$$;

/* The approval still describes the task, and whoever gave it is still the owner. */
create function nudge_private.runner_approval_current(p_workspace text,p_task uuid,p_revision integer,p_approver uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nudge_tasks t where t.workspace_id=p_workspace and t.id=p_task and t.revision=p_revision
   and t.status='pending' and t.deleted_at is null)
  and exists(select 1 from nudge_private.app_owner o where o.user_id=p_approver)
$$;

create function nudge_private.runner_receipt_body(p_status text,p_revision text,p_evidence jsonb) returns text
language sql stable set search_path='' as $$
 select 'Automated checks (not independent Codex review): '||upper(p_status)||' · approved revision '||p_revision||E'\n'||p_evidence::text
$$;

/*
 * Why a report cannot be accepted, or null. This checks that a report is complete and consistent
 * with the approval. It cannot show that the commands ran: the worker's identity is the attestation
 * boundary, and a compromised worker can send a consistent lie.
 */
create function nudge_private.runner_evidence_problem(p_status text,p_evidence jsonb,p_revision text,p_profile text) returns text
language plpgsql stable set search_path='' as $$
declare
 v_keys text[]; s jsonb; i integer:=0; v_clean boolean:=true; v_failed boolean:=false; v_reason jsonb;
begin
 if p_status is null or p_status not in ('verified','failed','blocked') then return 'unknown status';end if;
 if p_evidence is null or jsonb_typeof(p_evidence)<>'object' then return 'not an object';end if;
 if octet_length(p_evidence::text)>8192 then return 'too large';end if;
 select array_agg(t.k order by t.k collate "C") into v_keys from jsonb_object_keys(p_evidence) as t(k);
 if v_keys is distinct from array['profile','reason','steps','testedRevision','worktreeRemoved'] then return 'unexpected fields';end if;
 if p_evidence->'profile' is distinct from to_jsonb(p_profile) then return 'not the approved profile';end if;
 if p_evidence->'testedRevision' not in (to_jsonb(p_revision),'null'::jsonb) then return 'not the approved revision';end if;
 if jsonb_typeof(p_evidence->'worktreeRemoved') not in ('boolean','null') then return 'invalid cleanup';end if;
 if jsonb_typeof(p_evidence->'steps')<>'array' then return 'invalid steps';end if;
 if jsonb_array_length(p_evidence->'steps')>12 then return 'too many steps';end if;

 for s in select t.value from jsonb_array_elements(p_evidence->'steps') with ordinality as t(value,n) order by t.n loop
  i:=i+1;
  if jsonb_typeof(s)<>'object' then return 'invalid step';end if;
  select array_agg(t.k order by t.k collate "C") into v_keys from jsonb_object_keys(s) as t(k);
  if v_keys is distinct from array['durationMs','exitCode','program','step','timedOut'] then return 'unexpected step fields';end if;
  if s->'step' is distinct from to_jsonb(i) then return 'steps out of order';end if;
  if jsonb_typeof(s->'program')<>'string' or s->>'program' !~ '^[A-Za-z0-9._+-]{1,80}$' then return 'invalid program';end if;
  if jsonb_typeof(s->'timedOut')<>'boolean' then return 'invalid timeout';end if;
  if (s->'exitCode')::text !~ '^([0-9]{1,3}|null)$' then return 'invalid exit code';end if;
  if (s->'durationMs')::text !~ '^[0-9]{1,7}$' then return 'invalid duration';end if;
  if (s->>'exitCode')::integer>255 then return 'invalid exit code';end if;
  if (s->>'durationMs')::integer>3600000 then return 'invalid duration';end if;
  if not v_clean then return 'steps after an unsuccessful one';end if;
  v_clean:=(s->'exitCode')::text='0' and (s->'timedOut')::text='false';
  v_failed:=(s->'exitCode')::text not in ('0','null') and (s->'timedOut')::text='false';
 end loop;

 v_reason:=p_evidence->'reason';
 if p_status='blocked' then
  if v_reason not in ('"registered test timed out"'::jsonb,'"verification blocked; review local receipt"'::jsonb) then return 'invalid reason';end if;
  return null;
 end if;
 if p_evidence->'testedRevision' is distinct from to_jsonb(p_revision) then return 'revision not confirmed';end if;
 if i=0 then return 'no steps ran';end if;
 if (p_evidence->'worktreeRemoved')::text<>'true' then return 'checkout not cleaned up';end if;
 if p_status='verified' then
  if not v_clean then return 'a step did not succeed';end if;
  if v_reason<>'null'::jsonb then return 'invalid reason';end if;
 else
  if not v_failed then return 'no failed step';end if;
  if v_reason<>'"registered test failed"'::jsonb then return 'invalid reason';end if;
 end if;
 return null;
end;$$;

-- Deletion and revocation ---------------------------------------------------------------------

-- Preserve job history without preventing owner backup restore. A hard-deleted task cancels active jobs.
create function nudge_private.runner_task_removed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update nudge_private.runner_jobs set status='cancelled',finished_at=now(),evidence='{"reason":"Task was permanently deleted"}'
 where workspace_id=old.workspace_id and task_id=old.id and status in ('queued','running');
 return old;
end;$$;
create trigger runner_task_removed before delete on public.nudge_tasks for each row execute function nudge_private.runner_task_removed();

/* Revocation is final for work already approved: granting access again does not bring it back. */
create function nudge_private.runner_recheck(p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from nudge_private.runner_grants where user_id=p_user order by workspace_id for update;
 update nudge_private.runner_jobs j set status='cancelled',finished_at=now(),evidence='{"reason":"Runner access was revoked"}'
 where j.runner_id=p_user and j.status in ('queued','running') and not nudge_private.runner_authorized(p_user,j.workspace_id);
end;$$;
create function nudge_private.runner_access_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op<>'INSERT' then perform nudge_private.runner_recheck(old.user_id);end if;
 if tg_op<>'DELETE' then perform nudge_private.runner_recheck(new.user_id);end if;
 return null;
end;$$;
create trigger runner_membership_changed after insert or update or delete on nudge_private.memberships
 for each row execute function nudge_private.runner_access_changed();
create trigger runner_grant_removed after delete on nudge_private.runner_grants
 for each row execute function nudge_private.runner_access_changed();

/* Account deletion clears runner_id or approved_by; work without both cannot stay active. */
create function nudge_private.runner_job_orphaned() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.status in ('queued','running') and (new.runner_id is null or new.approved_by is null) then
  new.status:='cancelled';new.finished_at:=now();new.evidence:='{"reason":"Account was deleted"}';
 end if;
 return new;
end;$$;
create trigger runner_job_orphaned before update on nudge_private.runner_jobs
 for each row execute function nudge_private.runner_job_orphaned();

-- Receipts --------------------------------------------------------------------------------------
-- runner_jobs is the record; the comment is a readable copy of it. Members cannot add, change or
-- remove one (there is no delete privilege, and a soft delete is an update).
create policy runner_receipt_insert on public.nudge_comments as restrictive for insert to authenticated
 with check ((request_id is null or request_id not like 'runner-result:%') and lower(btrim(author_name))<>'nudge runner');
create policy runner_receipt_update on public.nudge_comments as restrictive for update to authenticated
 using (request_id is null or request_id not like 'runner-result:%')
 with check ((request_id is null or request_id not like 'runner-result:%') and lower(btrim(author_name))<>'nudge runner');

/*
 * Restore, with two additions. Locks are taken in the order above before anything is deleted, so a
 * restore cannot deadlock with a runner. And a backup is only a file: a receipt in it stays a receipt
 * only if it matches a finished job here; any other becomes an ordinary comment marked as a copy.
 */
create or replace function public.nudge_replace_workspace(p_workspace text, p_data jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not nudge_private.is_owner() then
    raise exception 'Only the owner can restore a backup.' using errcode = '42501';
  end if;
  -- One restore of a space at a time: a second one must lock the rows the first one put there.
  perform pg_advisory_xact_lock(hashtextextended('nudge_replace_workspace:' || p_workspace, 0));
  perform 1 from public.nudge_tasks t where t.workspace_id = p_workspace order by t.id for update;
  perform 1 from nudge_private.runner_grants g where g.workspace_id = p_workspace order by g.user_id for update;
  perform nudge_private.nudge_replace_workspace(p_workspace, p_data);
  update public.nudge_comments c set request_id = null, author_name = 'Nudge Runner (copy)'
  where c.workspace_id = p_workspace
    and (c.request_id like 'runner-result:%' or lower(btrim(c.author_name)) = 'nudge runner')
    and not exists (
      select 1 from nudge_private.runner_jobs j
      where j.workspace_id = c.workspace_id and j.task_id = c.task_id and c.request_id = 'runner-result:' || j.request_id::text
        and j.status in ('verified', 'failed', 'blocked') and c.author_kind = 'agent' and c.author_name = 'Nudge Runner'
        and c.body = nudge_private.runner_receipt_body(j.status, j.revision, j.evidence));
end;
$$;

-- Owner -----------------------------------------------------------------------------------------

create function public.nudge_runner_grant(p_user uuid,p_workspace text,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform nudge_private.require_owner();
 if p_enabled is null then raise exception 'Choose grant or revoke';end if;
 -- Pilot limited to Agents; grant structure is per-space for future configuration.
 if p_workspace is distinct from 'agents' then raise exception 'Pilot runner is limited to Agents' using errcode='42501';end if;
 if p_enabled then
  if exists(select 1 from nudge_private.app_owner where user_id=p_user)
     or not exists(select 1 from nudge_private.memberships where user_id=p_user and workspace_id=p_workspace)
     or exists(select 1 from nudge_private.memberships where user_id=p_user and workspace_id<>p_workspace)
  then raise exception 'Register a separate account that already has the space grant' using errcode='42501';end if;
  insert into nudge_private.runner_grants values(p_user,p_workspace) on conflict do nothing;
 else delete from nudge_private.runner_grants where user_id=p_user and workspace_id=p_workspace;
 end if;
end;$$;

create function public.nudge_runner_approve(p_request uuid,p_task uuid,p_runner uuid,p_project text,p_revision text,p_profile text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype; task_rev integer; v_active boolean;
begin
 perform nudge_private.require_owner();
 -- Held until commit: a deletion or restore either finishes first (no task, no approval) or waits
 -- and then cancels the job made here. Comments can still be added meanwhile.
 select t.revision,(t.status='pending' and t.deleted_at is null) into task_rev,v_active
 from public.nudge_tasks t where t.workspace_id='agents' and t.id=p_task for no key update;
 select * into j from nudge_private.runner_jobs where request_id=p_request;
 if not found then
  if v_active is not true then raise exception 'Task must be active in Agents' using errcode='42501';end if;
  perform 1 from nudge_private.runner_grants where user_id=p_runner and workspace_id='agents' for update;
  if not nudge_private.runner_authorized(p_runner,'agents') then raise exception 'Runner not registered or space revoked' using errcode='42501';end if;
  if exists(select 1 from nudge_private.runner_jobs where workspace_id='agents' and task_id=p_task and status in ('queued','running'))
  then raise exception 'This task already has a queued or running request';end if;
  insert into nudge_private.runner_jobs(request_id,workspace_id,task_id,task_revision,runner_id,project,revision,profile,approved_by)
  values(p_request,'agents',p_task,task_rev,p_runner,p_project,p_revision,p_profile,auth.uid())
  on conflict(request_id) do nothing returning * into j;
  if not found then select * into j from nudge_private.runner_jobs where request_id=p_request;end if;
 end if;
 if j.task_id is distinct from p_task or j.runner_id is distinct from p_runner or j.project is distinct from p_project
  or j.revision is distinct from p_revision or j.profile is distinct from p_profile then raise exception 'Request ID already used for different parameters';end if;
 -- The status now, which for a repeated call may be anything, including cancelled.
 return jsonb_build_object('requestId',j.request_id,'status',j.status);
end;$$;

/* The queue for one task, or for all. Active requests are always included; finished ones are limited. Never a lease token. */
create function public.nudge_runner_jobs(p_task uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform nudge_private.require_owner();
 return coalesce((select jsonb_agg(
   (to_jsonb(j)-'lease_token'-'submission')||jsonb_build_object('lease_expired',j.status='running' and j.lease_until<=clock_timestamp())
   order by (j.status in ('queued','running')) desc,j.approved_at desc,j.request_id)
  from (
   (select * from nudge_private.runner_jobs a where a.status in ('queued','running') and (p_task is null or a.task_id=p_task))
   union all
   (select * from nudge_private.runner_jobs f where f.status not in ('queued','running') and (p_task is null or f.task_id=p_task)
    order by f.approved_at desc limit 50)
  ) j),'[]'::jsonb);
end;$$;

-- Owner can cancel a queued job or expire a stale claim; nothing retries automatically.
create function public.nudge_runner_cancel(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype;
begin
 perform nudge_private.require_owner();
 select * into j from nudge_private.runner_jobs where request_id=p_request;
 if not found then raise exception 'No such request';end if;
 perform 1 from public.nudge_tasks t where t.workspace_id=j.workspace_id and t.id=j.task_id for no key update;
 select * into j from nudge_private.runner_jobs where request_id=p_request for update;
 if j.status='cancelled' then return jsonb_build_object('status',j.status);end if;
 if j.status not in ('queued','running') then raise exception 'This request already finished: %',j.status;end if;
 if j.status='running' and j.lease_until>clock_timestamp() then raise exception 'Job not queued or lease still active';end if;
 update nudge_private.runner_jobs set status='cancelled',finished_at=now(),evidence='{"reason":"Cancelled by the owner"}'
 where request_id=p_request;
 return jsonb_build_object('status','cancelled');
end;$$;

create function public.nudge_runner_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform nudge_private.require_owner();
 return coalesce((select jsonb_agg(jsonb_build_object('userId',g.user_id,'workspace',g.workspace_id,'email',u.email))
 from nudge_private.runner_grants g join auth.users u on u.id=g.user_id
 where nudge_private.runner_authorized(g.user_id,g.workspace_id)),'[]'::jsonb);
end;$$;

-- Worker ----------------------------------------------------------------------------------------

create function public.nudge_runner_next() returns uuid
language sql stable security definer set search_path='' as $$
 select q.request_id from nudge_private.runner_jobs q
 where q.status='queued' and q.runner_id=(select auth.uid())
 and nudge_private.runner_authorized((select auth.uid()),q.workspace_id)
 order by q.approved_at,q.request_id limit 1
$$;

create function public.nudge_runner_claim(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype;
begin
 select * into j from nudge_private.runner_jobs where request_id=p_request and runner_id=auth.uid();
 if not found then raise exception 'No approved request for this runner' using errcode='42501';end if;
 perform 1 from public.nudge_tasks t where t.workspace_id=j.workspace_id and t.id=j.task_id for no key update;
 perform 1 from nudge_private.runner_grants where user_id=auth.uid() and workspace_id=j.workspace_id for update;
 if not nudge_private.runner_authorized(auth.uid(),j.workspace_id) then raise exception 'No approved request for this runner' using errcode='42501';end if;
 select * into j from nudge_private.runner_jobs where request_id=p_request and runner_id=auth.uid() for update;
 if not found then raise exception 'No approved request for this runner' using errcode='42501';end if;
 if j.status<>'queued' then return jsonb_build_object('status',j.status,'claimed',false);end if;
 if not nudge_private.runner_approval_current(j.workspace_id,j.task_id,j.task_revision,j.approved_by) then
  update nudge_private.runner_jobs set status='blocked',finished_at=now(),evidence='{"reason":"Task no longer active or changed after approval"}' where request_id=p_request;
  return jsonb_build_object('status','blocked','claimed',false);
 end if;
 update nudge_private.runner_jobs set status='running',claimed_at=clock_timestamp(),lease_until=clock_timestamp()+interval '30 minutes',lease_token=gen_random_uuid()
 where request_id=p_request returning * into j;
 return jsonb_build_object('status','running','claimed',true,'leaseToken',j.lease_token,'leaseUntil',j.lease_until,
 'request',jsonb_build_object('version',1,'ticketId',j.task_id,'requestId',j.request_id,'project',j.project,'revision',j.revision,'profile',j.profile,'approval','approved'));
end;$$;

/*
 * Permission to run, asked for immediately before the first command and given at most once. A claim
 * held on the worker's disk is never enough. When the answer is lost the job is not run: the worker
 * reports it blocked, or the owner cancels it after the lease.
 */
create function public.nudge_runner_begin(p_request uuid,p_lease uuid,p_needed_seconds integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype; v_refused constant jsonb:='{"permitted":false,"reason":"not_authorized"}';
begin
 if p_lease is null or p_needed_seconds is null or p_needed_seconds not between 1 and 1800 then
  return '{"permitted":false,"reason":"invalid_request"}'::jsonb;
 end if;
 select * into j from nudge_private.runner_jobs where request_id=p_request and runner_id=auth.uid();
 if not found then return v_refused;end if;
 perform 1 from public.nudge_tasks t where t.workspace_id=j.workspace_id and t.id=j.task_id for no key update;
 perform 1 from nudge_private.runner_grants where user_id=auth.uid() and workspace_id=j.workspace_id for update;
 if not nudge_private.runner_authorized(auth.uid(),j.workspace_id) then return v_refused;end if;
 select * into j from nudge_private.runner_jobs where request_id=p_request and runner_id=auth.uid() for update;
 if not found or j.lease_token is distinct from p_lease then return v_refused;end if;
 if j.status<>'running' then return jsonb_build_object('permitted',false,'reason','not_running','status',j.status);end if;
 if j.started_at is not null then return jsonb_build_object('permitted',false,'reason','already_started','status',j.status);end if;
 if j.lease_until<=clock_timestamp() then return jsonb_build_object('permitted',false,'reason','lease_expired','status',j.status);end if;
 if j.lease_until<clock_timestamp()+make_interval(secs=>p_needed_seconds) then return jsonb_build_object('permitted',false,'reason','lease_too_short','status',j.status);end if;
 if not nudge_private.runner_approval_current(j.workspace_id,j.task_id,j.task_revision,j.approved_by) then
  update nudge_private.runner_jobs set status='blocked',finished_at=now(),evidence='{"reason":"Task no longer active or changed after approval"}' where request_id=p_request;
  return jsonb_build_object('permitted',false,'reason','task_changed','status','blocked');
 end if;
 update nudge_private.runner_jobs set started_at=clock_timestamp() where request_id=p_request;
 return jsonb_build_object('permitted',true,
 'request',jsonb_build_object('version',1,'ticketId',j.task_id,'requestId',j.request_id,'project',j.project,'revision',j.revision,'profile',j.profile,'approval','approved'));
end;$$;

create function public.nudge_runner_finish(p_request uuid,p_lease uuid,p_status text,p_evidence jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype; v_problem text; v_submission jsonb;
begin
 select * into j from nudge_private.runner_jobs where request_id=p_request and runner_id=auth.uid();
 if not found or p_lease is null then raise exception 'Unauthorized runner result' using errcode='NR001';end if;
 perform 1 from public.nudge_tasks t where t.workspace_id=j.workspace_id and t.id=j.task_id for no key update;
 perform 1 from nudge_private.runner_grants where user_id=auth.uid() and workspace_id=j.workspace_id for update;
 if not nudge_private.runner_authorized(auth.uid(),j.workspace_id) then raise exception 'Unauthorized runner result' using errcode='NR001';end if;
 select * into j from nudge_private.runner_jobs where request_id=p_request and runner_id=auth.uid() for update;
 if not found or j.lease_token is distinct from p_lease then raise exception 'Unauthorized runner result' using errcode='NR001';end if;

 v_problem:=nudge_private.runner_evidence_problem(p_status,p_evidence,j.revision,j.profile);
 if v_problem is not null then raise exception 'Invalid evidence: %',v_problem using errcode='NR001';end if;
 v_submission:=jsonb_build_object('status',p_status,'evidence',p_evidence);
 if j.status in ('verified','failed','blocked') then
  if j.submission is not distinct from v_submission then return jsonb_build_object('status',j.status,'replayed',true);end if;
  raise exception 'Result already finalized' using errcode='NR001';
 end if;
 if j.status<>'running' then raise exception 'Request was cancelled' using errcode='NR001';end if;
 if j.lease_until<=clock_timestamp() then raise exception 'Lease expired' using errcode='NR001';end if;
 if p_status<>'blocked' and j.started_at is null then raise exception 'Run was never permitted to start' using errcode='NR001';end if;
 if not nudge_private.runner_approval_current(j.workspace_id,j.task_id,j.task_revision,j.approved_by) then
  update nudge_private.runner_jobs set status='blocked',finished_at=now(),evidence='{"reason":"Task changed after approval"}',submission=v_submission where request_id=p_request;
  return jsonb_build_object('status','blocked','replayed',false);
 end if;
 -- Final state and same-ticket comment commit together, never close the task.
 insert into public.nudge_comments(workspace_id,id,task_id,author_kind,author_name,body,request_id)
 values(j.workspace_id,gen_random_uuid(),j.task_id,'agent','Nudge Runner',
 nudge_private.runner_receipt_body(p_status,j.revision,p_evidence),'runner-result:'||p_request::text);
 update nudge_private.runner_jobs set status=p_status,finished_at=now(),evidence=p_evidence,submission=v_submission where request_id=p_request;
 return jsonb_build_object('status',p_status,'replayed',false);
end;$$;

revoke all on function nudge_private.runner_authorized(uuid,text),nudge_private.runner_approval_current(text,uuid,integer,uuid),
 nudge_private.runner_receipt_body(text,text,jsonb),nudge_private.runner_evidence_problem(text,jsonb,text,text),
 nudge_private.runner_task_removed(),nudge_private.runner_recheck(uuid),nudge_private.runner_access_changed(),nudge_private.runner_job_orphaned()
 from public,anon,authenticated;
revoke all on function public.nudge_replace_workspace(text,jsonb),public.nudge_runner_list(),public.nudge_runner_next(),public.nudge_runner_grant(uuid,text,boolean),
 public.nudge_runner_approve(uuid,uuid,uuid,text,text,text),public.nudge_runner_jobs(uuid),public.nudge_runner_claim(uuid),
 public.nudge_runner_begin(uuid,uuid,integer),public.nudge_runner_finish(uuid,uuid,text,jsonb),public.nudge_runner_cancel(uuid) from public,anon,authenticated;
grant execute on function public.nudge_replace_workspace(text,jsonb),public.nudge_runner_list(),public.nudge_runner_next(),public.nudge_runner_grant(uuid,text,boolean),
 public.nudge_runner_approve(uuid,uuid,uuid,text,text,text),public.nudge_runner_jobs(uuid),public.nudge_runner_claim(uuid),
 public.nudge_runner_begin(uuid,uuid,integer),public.nudge_runner_finish(uuid,uuid,text,jsonb),public.nudge_runner_cancel(uuid) to authenticated;
commit;
