-- Additive Nudge Team queue. Review and test before applying to a real project.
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
 runner_id uuid not null references auth.users(id),
 project text not null check(project ~ '^[A-Za-z0-9_-]{1,80}$'),
 revision text not null check(revision ~ '^[0-9a-f]{40}$'),
 profile text not null check(profile ~ '^[A-Za-z0-9_-]{1,80}$'),
 status text not null default 'queued' check(status in ('queued','running','verified','failed','blocked','cancelled')),
 approved_by uuid not null references auth.users(id),
 approved_at timestamptz not null default now(),
 claimed_at timestamptz, lease_until timestamptz, lease_token uuid,
 finished_at timestamptz, evidence jsonb
);
-- Preserve job history without preventing owner backup restore. A hard-deleted task cancels active jobs.
create function nudge_private.runner_task_removed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update nudge_private.runner_jobs set status='cancelled',finished_at=now()
 where workspace_id=old.workspace_id and task_id=old.id and status in ('queued','running');
 return old;
end;$$;
revoke all on function nudge_private.runner_task_removed() from public,anon,authenticated;
create trigger runner_task_removed before delete on public.nudge_tasks for each row execute function nudge_private.runner_task_removed();

create unique index runner_one_active_per_ticket on nudge_private.runner_jobs(workspace_id,task_id)
 where status in ('queued','running');
revoke all on nudge_private.runner_grants,nudge_private.runner_jobs from public,anon,authenticated;
-- Reserve machine evidence IDs: ordinary workspace members cannot forge or amend receipts.
create policy runner_receipt_insert on public.nudge_comments as restrictive for insert to authenticated
 with check (request_id is null or request_id not like 'runner-result:%');
create policy runner_receipt_update on public.nudge_comments as restrictive for update to authenticated
 using (request_id is null or request_id not like 'runner-result:%')
 with check (request_id is null or request_id not like 'runner-result:%');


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
declare j nudge_private.runner_jobs%rowtype; task_rev integer;
begin
 perform nudge_private.require_owner();
 select * into j from nudge_private.runner_jobs where request_id=p_request;
 if found then
   if j.task_id is distinct from p_task or j.runner_id is distinct from p_runner or j.project is distinct from p_project
   or j.revision is distinct from p_revision or j.profile is distinct from p_profile then raise exception 'Request ID already used for different parameters';end if;
   return jsonb_build_object('requestId',j.request_id,'status',j.status);
 end if;
 select revision into task_rev from public.nudge_tasks where workspace_id='agents' and id=p_task and status='pending' and deleted_at is null;
 if not found then raise exception 'Task must be active in Agents' using errcode='42501';end if;
 if not exists(select 1 from nudge_private.runner_grants g join nudge_private.memberships m using(user_id,workspace_id)
 where g.user_id=p_runner and g.workspace_id='agents' and not exists(select 1 from nudge_private.memberships others where others.user_id=g.user_id and others.workspace_id<>g.workspace_id)) then raise exception 'Runner not registered or space revoked' using errcode='42501';end if;
 insert into nudge_private.runner_jobs(request_id,workspace_id,task_id,task_revision,runner_id,project,revision,profile,approved_by)
 values(p_request,'agents',p_task,task_rev,p_runner,p_project,p_revision,p_profile,auth.uid())
 on conflict(request_id) do nothing returning * into j;
 if not found then
  select * into j from nudge_private.runner_jobs where request_id=p_request;
  if j.task_id is distinct from p_task or j.runner_id is distinct from p_runner or j.project is distinct from p_project
    or j.revision is distinct from p_revision or j.profile is distinct from p_profile then raise exception 'Request ID already used for different parameters';end if;
 end if;
 return jsonb_build_object('requestId',j.request_id,'status',j.status);
end;$$;

-- Owner can see the queue, without exposing any lease token.
create function public.nudge_runner_jobs() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform nudge_private.require_owner();
 return coalesce((select jsonb_agg(to_jsonb(j)-'lease_token' order by approved_at desc) from
   (select * from nudge_private.runner_jobs order by approved_at desc limit 100) j),'[]'::jsonb);
end;$$;

create function public.nudge_runner_claim(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype;
begin
 select q.* into j from nudge_private.runner_jobs q where q.request_id=p_request and q.runner_id=auth.uid()
 and exists(select 1 from nudge_private.runner_grants g join nudge_private.memberships m using(user_id,workspace_id)
 where g.user_id=auth.uid() and g.workspace_id=q.workspace_id and not exists(select 1 from nudge_private.memberships others where others.user_id=g.user_id and others.workspace_id<>g.workspace_id)) for update;
 if not found then raise exception 'No approved request for this runner' using errcode='42501';end if;
 if j.status<>'queued' then return jsonb_build_object('status',j.status,'claimed',false);end if;
 if not exists(select 1 from public.nudge_tasks t where t.workspace_id=j.workspace_id and t.id=j.task_id and t.revision=j.task_revision and t.status='pending' and t.deleted_at is null) then
  update nudge_private.runner_jobs set status='blocked',finished_at=now(),evidence='{"reason":"Task no longer active or changed after approval"}' where request_id=p_request;
  return jsonb_build_object('status','blocked','claimed',false);
 end if;
 update nudge_private.runner_jobs set status='running',claimed_at=now(),lease_until=now()+interval '30 minutes',lease_token=gen_random_uuid()
 where request_id=p_request returning * into j;
 return jsonb_build_object('status','running','claimed',true,'leaseToken',j.lease_token,'leaseUntil',j.lease_until,
 'request',jsonb_build_object('version',1,'ticketId',j.task_id,'requestId',j.request_id,'project',j.project,'revision',j.revision,'profile',j.profile,'approval','approved'));
end;$$;

create function public.nudge_runner_finish(p_request uuid,p_lease uuid,p_status text,p_evidence jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype;
begin
 select q.* into j from nudge_private.runner_jobs q where q.request_id=p_request and q.runner_id=auth.uid()
 and exists(select 1 from nudge_private.runner_grants g join nudge_private.memberships m using(user_id,workspace_id)
 where g.user_id=auth.uid() and g.workspace_id=q.workspace_id and not exists(select 1 from nudge_private.memberships others where others.user_id=g.user_id and others.workspace_id<>g.workspace_id)) for update;
 if not found or j.lease_token is distinct from p_lease or p_lease is null then raise exception 'Unauthorized runner result' using errcode='42501';end if;
 if p_status is null or p_status not in ('verified','failed','blocked') or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
 or octet_length(p_evidence::text)>8192 then raise exception 'Invalid evidence';end if;
 if p_status='verified' and p_evidence->>'testedRevision' is distinct from j.revision then raise exception 'Evidence must match the approved revision';end if;
 if j.status in ('verified','failed','blocked') then
   if j.status=p_status and j.evidence=p_evidence then return jsonb_build_object('status',j.status,'replayed',true);end if;
   raise exception 'Result already finalized';
 end if;
 if j.status<>'running' or j.lease_until<=now() then raise exception 'Lease invalid or expired' using errcode='42501';end if;
 if not exists(select 1 from public.nudge_tasks where workspace_id=j.workspace_id and id=j.task_id and revision=j.task_revision and status='pending' and deleted_at is null) then
  update nudge_private.runner_jobs set status='blocked',finished_at=now(),evidence='{"reason":"Task changed after approval"}' where request_id=p_request;
  return jsonb_build_object('status','blocked','replayed',false);
 end if;
 -- Final state and same-ticket comment commit together, never close the task.
 insert into public.nudge_comments(workspace_id,id,task_id,author_kind,author_name,body,request_id)
 values(j.workspace_id,gen_random_uuid(),j.task_id,'agent','Nudge Runner',
 'Automated checks (not independent Codex review): '||upper(p_status)||' · approved revision '||j.revision||E'\n'||p_evidence::text,
 'runner-result:'||p_request::text);
 update nudge_private.runner_jobs set status=p_status,finished_at=now(),evidence=p_evidence where request_id=p_request;
 return jsonb_build_object('status',p_status,'replayed',false);
end;$$;

-- Owner can cancel a queued job or expire a stale claim; nothing retries automatically.
create function public.nudge_runner_cancel(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nudge_private.runner_jobs%rowtype;
begin
 perform nudge_private.require_owner();
 update nudge_private.runner_jobs set status='cancelled',finished_at=now()
 where request_id=p_request and (status='queued' or (status='running' and lease_until<=now())) returning * into j;
 if not found then raise exception 'Job not queued or lease still active';end if;
 return jsonb_build_object('status',j.status);
end;$$;

create function public.nudge_runner_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform nudge_private.require_owner();
 return coalesce((select jsonb_agg(jsonb_build_object('userId',g.user_id,'workspace',g.workspace_id,'email',u.email))
 from nudge_private.runner_grants g join auth.users u on u.id=g.user_id
 join nudge_private.memberships m using(user_id,workspace_id)
 where not exists(select 1 from nudge_private.memberships others where others.user_id=g.user_id and others.workspace_id<>g.workspace_id)),'[]'::jsonb);
end;$$;

create function public.nudge_runner_next() returns uuid
language sql stable security definer set search_path='' as $$
 select q.request_id from nudge_private.runner_jobs q
 where q.status='queued' and q.runner_id=(select auth.uid())
 and exists(select 1 from nudge_private.runner_grants g join nudge_private.memberships m using(user_id,workspace_id)
 where g.user_id=(select auth.uid()) and g.workspace_id=q.workspace_id
 and not exists(select 1 from nudge_private.memberships others where others.user_id=g.user_id and others.workspace_id<>g.workspace_id))
 order by q.approved_at limit 1
$$;

create function public.nudge_runner_state(p_request uuid) returns text
language sql stable security definer set search_path='' as $$
 select q.status from nudge_private.runner_jobs q where q.request_id=p_request and q.runner_id=(select auth.uid())
 and exists(select 1 from nudge_private.runner_grants g join nudge_private.memberships m using(user_id,workspace_id)
 where g.user_id=(select auth.uid()) and g.workspace_id=q.workspace_id
 and not exists(select 1 from nudge_private.memberships others where others.user_id=g.user_id and others.workspace_id<>g.workspace_id))
$$;

revoke all on function public.nudge_runner_state(uuid),public.nudge_runner_list(),public.nudge_runner_next(),public.nudge_runner_grant(uuid,text,boolean),public.nudge_runner_approve(uuid,uuid,uuid,text,text,text),
public.nudge_runner_jobs(),public.nudge_runner_claim(uuid),public.nudge_runner_finish(uuid,uuid,text,jsonb),public.nudge_runner_cancel(uuid) from public,anon,authenticated;
grant execute on function public.nudge_runner_state(uuid),public.nudge_runner_list(),public.nudge_runner_next(),public.nudge_runner_grant(uuid,text,boolean),public.nudge_runner_approve(uuid,uuid,uuid,text,text,text),
public.nudge_runner_jobs(),public.nudge_runner_claim(uuid),public.nudge_runner_finish(uuid,uuid,text,jsonb),public.nudge_runner_cancel(uuid) to authenticated;
commit;
