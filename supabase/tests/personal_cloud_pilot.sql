-- Synthetic fixtures only; run in a disposable local database after migrations.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

insert into auth.users (id, email, created_at, updated_at)
values ('a1111111-1111-4111-8111-111111111111', 'pilot-one@example.test', now(), now()),
       ('b2222222-2222-4222-8222-222222222222', 'pilot-two@example.test', now(), now()),
       ('c3333333-3333-4333-8333-333333333333', 'not-allowed@example.test', now(), now());
insert into nudge_private.pilot_members (user_id) values
 ('a1111111-1111-4111-8111-111111111111'), ('b2222222-2222-4222-8222-222222222222');

set local role anon;
select throws_ok('select * from public.nudge_pilot_tasks', '42501', null, 'signed-out reads are denied');
select throws_ok(
 $$select * from public.nudge_pilot_create('d4444444-4444-4444-8444-444444444444','No','',null)$$,
 '42501', null, 'signed-out writes are denied');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1111111-1111-4111-8111-111111111111',true);
select ok(public.nudge_pilot_access(), 'allowlisted account may use pilot');
select results_eq(
 $$select title, revision from public.nudge_pilot_create('d4444444-4444-4444-8444-444444444444','Create from phone','',null)$$,
 $$values ('Create from phone'::text, 1)$$, 'phone creates fixture');
select results_eq(
 $$select count(*) from public.nudge_pilot_create('d4444444-4444-4444-8444-444444444444','Create from phone','',null)$$,
 $$values (1::bigint)$$, 'replaying the same request key succeeds');
select results_eq(
 $$select count(*) from public.nudge_pilot_tasks$$,
 $$values (1::bigint)$$, 'separate request sees exactly one task');
select results_eq(
 $$select revision, completed_at is not null from public.nudge_pilot_update('d4444444-4444-4444-8444-444444444444',1,'Create from phone','',null,true)$$,
 $$values (2, true)$$, 'Mac completes at current revision');
select is_empty(
 $$select * from public.nudge_pilot_update('d4444444-4444-4444-8444-444444444444',1,'Stale edit','',null,false)$$,
 'stale phone edit changes nothing');
select results_eq(
 $$select title, revision, completed_at is not null from public.nudge_pilot_tasks$$,
 $$values ('Create from phone'::text, 2, true)$$, 'phone sees completed task and unchanged title');
select results_eq(
 $$select revision, completed_at is null from public.nudge_pilot_update('d4444444-4444-4444-8444-444444444444',2,'Reopened','Updated note',null,false)$$,
 $$values (3, true)$$, 'latest draft may edit and reopen');
select throws_ok(
 $$update public.nudge_pilot_tasks set title = 'Direct write'$$, '42501', null,
 'direct writes cannot bypass the revision RPC');
select set_config('request.jwt.claim.sub','b2222222-2222-4222-8222-222222222222',true);
select is_empty('select * from public.nudge_pilot_tasks', 'other allowlisted user cannot read owner rows');
select is_empty(
 $$select * from public.nudge_pilot_update('d4444444-4444-4444-8444-444444444444',3,'Wrong owner','',null,false)$$,
 'other allowlisted user cannot modify owner rows');
select set_config('request.jwt.claim.sub','c3333333-3333-4333-8333-333333333333',true);
select ok(not public.nudge_pilot_access(), 'another authenticated account is not allowlisted');
select throws_ok(
 $$select * from public.nudge_pilot_create('e5555555-5555-4555-8555-555555555555','Not allowed','',null)$$,
 '42501', null, 'non-allowlisted accounts cannot create tasks');

select * from finish();
rollback;
