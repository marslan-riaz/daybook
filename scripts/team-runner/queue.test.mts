import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { startStack, ACCOUNTS, PASSWORD } from '../cloud-test/stack.mjs';
import { verify } from './runner.mts';
import { runApprovedOnce, runNextApproved } from './worker.mts';
import { markSynthetic, unconfined } from './testing/unconfined.mts';
const here=path.dirname(fileURLToPath(import.meta.url));
const stack=await startStack();
const fixture=await mkdtemp(path.join(here,'queue-fixture-'));
let owner:any, worker:any, member:any, stranger:any, anon:any;
const task=randomUUID(), wrongSpace=randomUUID(), revisionFixture=path.join(fixture,'repo'), runnerRoot=path.join(fixture,'state'), workRoot=path.join(fixture,'work');
const git=execFileSync('/bin/sh',['-c','command -v git'],{encoding:'utf8'}).trim();
const runGit=(...args:string[])=>execFileSync(git,['-C',revisionFixture,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const auth=async (who:keyof typeof ACCOUNTS)=>{const c=createClient(stack.url,stack.key,{auth:{persistSession:false,autoRefreshToken:false}});const {error}=await c.auth.signInWithPassword({email:ACCOUNTS[who].email,password:PASSWORD});if(error)throw error;return c};
const rpc=async(c:any,name:string,args?:any)=>{const r=await c.rpc(name,args);if(r.error)throw Object.assign(new Error(r.error.message),{code:r.error.code});return r.data};
const sql=async(text:string,args?:unknown[])=>(await stack.db.query(text,args)).rows;
try {
 [owner,worker,member,stranger]=await Promise.all([auth('owner'),auth('worker'),auth('one'),auth('stranger')]);
 anon=createClient(stack.url,stack.key,{auth:{persistSession:false,autoRefreshToken:false}});
 for(let i=0;i<50;i++){const r=await owner.rpc('nudge_runner_jobs');if(!r.error)break;if(i===49)throw r.error;await new Promise(r=>setTimeout(r,100));}
 await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_granted:true});
 await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.one.id,p_workspace:'agents',p_granted:true});
 await rpc(owner,'nudge_runner_grant',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_enabled:true});
 const newTask=async(id:string=randomUUID(),workspace_id='agents')=>{const {error}=await owner.from('nudge_tasks').insert({workspace_id,id,title:'Synthetic queue task',week_start:'2026-12-21'});if(error)throw error;return id;};
 await newTask(task);await newTask(wrongSpace,'personal');
 for(const dir of [revisionFixture,runnerRoot,workRoot])await mkdir(dir);
 await markSynthetic(fixture);
 runGit('init','-q');runGit('config','user.email','fake@example.test');runGit('config','user.name','Synthetic');
 await writeFile(path.join(revisionFixture,'verify.mjs'),'console.log("QUEUE_SYNTHETIC_OK")');runGit('add','.');runGit('commit','-qm','test');
 const revision=runGit('rev-parse','HEAD');
 const config={git,runRoot:runnerRoot,workRoot,projects:{demo:{repo:revisionFixture,profiles:{quick:{commands:[{program:process.execPath,args:['verify.mjs'],timeoutMs:10000}]}}}}};
 const options={isolation:unconfined};
 const request=randomUUID();
 const params={p_request:request,p_task:task,p_runner:ACCOUNTS.worker.id,p_project:'demo',p_revision:revision,p_profile:'quick'};

 const step=(n=1,change={})=>({step:n,program:'node',exitCode:0,timedOut:false,durationMs:5,...change});
 const good=(change={})=>({testedRevision:revision,profile:'quick',steps:[step()],worktreeRemoved:true,reason:null,...change});
 const approve=async(p_task:string)=>{const p_request=randomUUID();assert.equal((await rpc(owner,'nudge_runner_approve',{...params,p_request,p_task})).status,'queued');return p_request;};
 /** An approved, claimed job on a task of its own, with permission to run unless told otherwise. */
 const started=async(begin=true)=>{
   const p_task=await newTask(),p_request=await approve(p_task),claim=await rpc(worker,'nudge_runner_claim',{p_request});assert.equal(claim.claimed,true);
   const ids={p_request,p_lease:claim.leaseToken};
   if(begin)assert.equal((await rpc(worker,'nudge_runner_begin',{...ids,p_needed_seconds:70})).permitted,true);
   return {p_task,p_request,ids};
 };
 const begin=(ids:any,p_needed_seconds=70)=>rpc(worker,'nudge_runner_begin',{...ids,p_needed_seconds});
 const finish=(ids:any,p_status='verified',p_evidence:any=good())=>rpc(worker,'nudge_runner_finish',{...ids,p_status,p_evidence});
 const job=async(p_request:string)=>(await sql('select * from nudge_private.runner_jobs where request_id=$1',[p_request]))[0];
 const receipts=async(p_request:string)=>(await sql('select * from nudge_comments where request_id=$1',['runner-result:'+p_request]));
 const expire=(p_request:string)=>sql("update nudge_private.runner_jobs set lease_until=now()-interval '1 second' where request_id=$1",[p_request]);
 const access=(p_granted:boolean)=>rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_granted});
 const never={code:'NR001'};

 await test('only owner approves and registers restricted runner, wrong-space request denied',async()=>{
   await assert.rejects(rpc(member,'nudge_runner_approve',params));await assert.rejects(rpc(anon,'nudge_runner_approve',params));
   await assert.rejects(rpc(worker,'nudge_runner_grant',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_enabled:true}));
   await assert.rejects(rpc(owner,'nudge_runner_grant',{p_user:ACCOUNTS.worker.id,p_workspace:'personal',p_enabled:true}));
   await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.one.id,p_workspace:'personal',p_granted:true});
   await assert.rejects(rpc(owner,'nudge_runner_grant',{p_user:ACCOUNTS.one.id,p_workspace:'agents',p_enabled:true}));
   assert.equal((await rpc(owner,'nudge_runner_list')).length,1);
   await assert.rejects(rpc(owner,'nudge_runner_approve',{...params,p_task:wrongSpace}));
   await assert.rejects(rpc(member,'nudge_runner_jobs'));
   assert.equal((await rpc(owner,'nudge_runner_approve',params)).status,'queued');
   assert.equal((await rpc(owner,'nudge_runner_approve',params)).status,'queued');
   await assert.rejects(rpc(owner,'nudge_runner_approve',{...params,p_profile:'other'}));
   await assert.rejects(rpc(owner,'nudge_runner_approve',{...params,p_request:randomUUID()}),/already has a queued or running/);
 });
 let claim:any;
 await test('only registered assigned worker atomically claims; duplicate not launched',async()=>{
   await assert.rejects(rpc(member,'nudge_runner_claim',{p_request:request}));
   await assert.rejects(rpc(stranger,'nudge_runner_claim',{p_request:request}));
   const claims=await Promise.all([rpc(worker,'nudge_runner_claim',{p_request:request}),rpc(worker,'nudge_runner_claim',{p_request:request})]);
   assert.equal(claims.filter(c=>c.claimed).length,1);claim=claims.find(c=>c.claimed);
   assert.equal(claim.request.revision,revision);
   const [listed]=await rpc(owner,'nudge_runner_jobs');assert.equal(listed.request_id,request);
   assert.equal('lease_token' in listed||'submission' in listed,false);
 });
 await test('worker executes approved exact commit and result appears once on original task',async()=>{
   const ids={p_request:request,p_lease:claim.leaseToken};
   const result=(await verify(config,claim.request,{...options,authorize:s=>begin(ids,s)})).result;assert.equal(result.status,'verified');assert.match(result.steps[0].stdout,/QUEUE_SYNTHETIC_OK/);
   const evidence=good({steps:result.steps.map((s,i)=>step(i+1,{program:path.basename(s.command[0]),durationMs:s.durationMs}))});
   await assert.rejects(finish(ids,'verified',{...evidence,testedRevision:'0'.repeat(40)}),never);
   await assert.rejects(finish({...ids,p_lease:randomUUID()},'verified',evidence),never);
   assert.equal((await finish(ids,'verified',evidence)).replayed,false);
   assert.equal((await finish(ids,'verified',evidence)).replayed,true);
   await assert.rejects(finish(ids,'verified',{...evidence,steps:[step(1,{durationMs:6})]}),/already finalized/);
   const comments=await owner.from('nudge_comments').select('body,task_id,request_id').eq('workspace_id','agents').eq('task_id',task);
   assert.equal(comments.data.length,1);
   const forged=await member.from('nudge_comments').insert({workspace_id:'agents',id:randomUUID(),task_id:task,author_kind:'agent',author_name:'fake',body:'VERIFIED',request_id:'runner-result:'+randomUUID()});assert.ok(forged.error);
   const attempted=await member.from('nudge_comments').update({body:'tampered'}).eq('request_id','runner-result:'+request).select();assert.equal(attempted.data?.length??0,0);
   assert.match(comments.data[0].body,/Automated checks \(not independent Codex review\): VERIFIED/);
   const saved=await owner.from('nudge_tasks').select('status').eq('workspace_id','agents').eq('id',task).single();assert.equal(saved.data.status,'pending');
   const denied=await stranger.from('nudge_comments').select('body').eq('task_id',task);assert.equal(denied.data.length,0);
 });
 await test('members cannot imitate, hide or delete a receipt',async()=>{
   for(const author_name of ['Nudge Runner',' nudge runner '])assert.ok((await member.from('nudge_comments').insert({workspace_id:'agents',id:randomUUID(),task_id:task,author_kind:'agent',author_name,body:'VERIFIED'})).error);
   for(const c of [member,owner,worker]){
     const hidden=await c.from('nudge_comments').update({deleted_at:new Date().toISOString()}).eq('request_id','runner-result:'+request).select();assert.equal(hidden.data?.length??0,0);
     assert.ok((await c.from('nudge_comments').delete().eq('request_id','runner-result:'+request)).error);
   }
   assert.equal((await receipts(request))[0].deleted_at,null);
 });
 await test('real worker adapter claims, verifies and reports without manual handoff',async()=>{
   const workerRequest=await approve(task);
   const result=await runNextApproved(worker,config,options);
   assert.equal(result.status,'verified');assert.equal(result.testedRevision,revision);
   const again=await runApprovedOnce(worker,workerRequest,config,options);assert.equal(again.replayed,true);
   assert.equal((await receipts(workerRequest)).length,1);
 });

 await test('permission to run is given once, to the lease holder, with enough time left',async()=>{
   const s=await started(false);
   await assert.rejects(finish(s.ids),/never permitted/);
   for(const c of [member,stranger])assert.equal((await rpc(c,'nudge_runner_begin',{...s.ids,p_needed_seconds:70})).reason,'not_authorized');
   await assert.rejects(rpc(anon,'nudge_runner_begin',{...s.ids,p_needed_seconds:70}));
   assert.equal((await begin({...s.ids,p_lease:randomUUID()})).reason,'not_authorized');
   for(const n of [0,1801])assert.equal((await begin(s.ids,n)).reason,'invalid_request');
   await sql("update nudge_private.runner_jobs set lease_until=now()+interval '30 seconds' where request_id=$1",[s.p_request]);
   assert.equal((await begin(s.ids)).reason,'lease_too_short');
   const both=await Promise.all([begin(s.ids,5),begin(s.ids,5)]);
   assert.deepEqual(both.map(r=>r.permitted).sort(),[false,true]);assert.equal(both.find(r=>!r.permitted).reason,'already_started');
   await expire(s.p_request);assert.equal((await begin(s.ids)).permitted,false);
   await assert.rejects(finish(s.ids),/Lease expired/);
   assert.equal((await rpc(owner,'nudge_runner_jobs',{p_task:s.p_task}))[0].lease_expired,true);
   assert.equal((await rpc(owner,'nudge_runner_cancel',{p_request:s.p_request})).status,'cancelled');
   await assert.rejects(finish(s.ids),never);assert.equal((await receipts(s.p_request)).length,0);
 });
 await test('fabricated, malformed or oversized evidence is refused and leaves no trace',async()=>{
   const s=await started();
   const failed=(change={})=>good({steps:[step(1,{exitCode:1})],reason:'registered test failed',...change});
   const bad:[string,any][]=[
     ['verified',null],['verified',[]],['verified','x'],['verified',{}],['verified',{testedRevision:revision}],['done',good()],
     ['verified',good({extra:1})],['verified',good({profile:'other'})],['verified',good({testedRevision:null})],
     ['verified',good({steps:[]})],['verified',good({steps:{}})],['verified',good({steps:['x']})],['verified',good({worktreeRemoved:false})],['verified',good({worktreeRemoved:null})],['verified',good({worktreeRemoved:'true'})],['verified',good({reason:'fine'})],
     ...[{exitCode:1},{exitCode:null},{exitCode:'0'},{exitCode:0.5},{exitCode:-1},{timedOut:true},{timedOut:null},{timedOut:'false'},{durationMs:-1},{durationMs:9999999},{durationMs:null},{program:'../x'},{program:''},{program:1},{step:2},{note:'x'}].map(c=>['verified',good({steps:[step(1,c)]})] as [string,any]),
     ['verified',good({steps:[step(1,{exitCode:1}),step(2)]})],['verified',good({steps:[step(1),step(1)]})],['verified',good({steps:Array.from({length:13},(_,i)=>step(i+1))})],['verified',good({reason:'x'.repeat(9000)})],
     ['failed',good()],['failed',failed({steps:[step()]})],['failed',failed({steps:[]})],['failed',failed({steps:[step(1,{exitCode:1,timedOut:true})]})],['failed',failed({steps:[step(1,{exitCode:null})]})],['failed',failed({reason:'other'})],['failed',failed({steps:[step(1,{exitCode:300})]})],
     ['blocked',good()],['blocked',good({reason:'/Users/someone/secret'})],['blocked',good({profile:'other',reason:'registered test timed out'})],
   ];
   for(const [status,evidence] of bad)await assert.rejects(finish(s.ids,status,evidence),never,JSON.stringify([status,evidence]).slice(0,200));
   assert.equal((await job(s.p_request)).status,'running');assert.equal((await receipts(s.p_request)).length,0);
   assert.equal((await finish(s.ids,'failed',failed())).status,'failed');
   const timed=await started();
   assert.equal((await finish(timed.ids,'blocked',good({steps:[step(1,{exitCode:null,timedOut:true})],reason:'registered test timed out'}))).status,'blocked');
 });

 await test('revocation blocks claim even after approval, owner can cancel queued job',async()=>{
   const second=await approve(task);
   await access(false);
   await assert.rejects(rpc(worker,'nudge_runner_claim',{p_request:second}));
   assert.equal((await rpc(owner,'nudge_runner_cancel',{p_request:second})).status,'cancelled');
   assert.equal((await rpc(owner,'nudge_runner_cancel',{p_request:second})).status,'cancelled');
   await access(true);
 });
 await test('revocation at any stage is final, even when access is given back',async()=>{
   const registration=(p_enabled:boolean)=>rpc(owner,'nudge_runner_grant',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_enabled});
   const secondSpace=(p_granted:boolean)=>rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.worker.id,p_workspace:'office',p_granted});
   for(const [revoke,restore] of [[()=>access(false),()=>access(true)],[()=>registration(false),()=>registration(true)],[()=>secondSpace(true),()=>secondSpace(false)]] as const){
     const queued=await approve(await newTask()),claimed=await started(false),running=await started();
     await revoke();
     assert.equal((await begin(claimed.ids)).permitted,false);await assert.rejects(finish(running.ids),never);
     await restore();
     assert.equal(await rpc(worker,'nudge_runner_next'),null);
     assert.equal((await rpc(worker,'nudge_runner_claim',{p_request:queued})).claimed,false);
     assert.equal((await begin(claimed.ids)).permitted,false);await assert.rejects(finish(running.ids),never);
     for(const id of [queued,claimed.p_request,running.p_request]){assert.equal((await job(id)).status,'cancelled');assert.equal((await receipts(id)).length,0);}
   }
 });
 await test('changed ticket blocks stale approval; hard task replacement cancels active job without deleting history',async()=>{
   const changed=await approve(task);
   const edit=(id:string)=>sql("update nudge_tasks set title='Updated by owner' where workspace_id='agents' and id=$1",[id]);
   const updated=await owner.from('nudge_tasks').update({title:'Updated by owner'}).eq('workspace_id','agents').eq('id',task);if(updated.error)throw updated.error;
   assert.equal((await rpc(worker,'nudge_runner_claim',{p_request:changed})).status,'blocked');
   const before=await started(false);await edit(before.p_task);
   assert.equal((await begin(before.ids)).reason,'task_changed');assert.equal((await job(before.p_request)).status,'blocked');
   // Changed while running: the outcome is downgraded, and a repeated delivery gets the same answer.
   const during=await started();await edit(during.p_task);
   assert.deepEqual(await finish(during.ids),{status:'blocked',replayed:false});
   assert.deepEqual(await finish(during.ids),{status:'blocked',replayed:true});
   assert.equal((await receipts(during.p_request)).length,0);
   const removed=await started();
   await sql('delete from nudge_tasks where workspace_id=$1 and id=$2',['agents',removed.p_task]);
   const [listed]=await rpc(owner,'nudge_runner_jobs',{p_task:removed.p_task});assert.equal(listed.status,'cancelled');
   await assert.rejects(finish(removed.ids),never);
 });

 /** Runs `first` in an open transaction, starts `second`, checks it waits, then commits the first. */
 const overlap=async(first:(q:(text:string,args?:unknown[])=>Promise<any>)=>Promise<unknown>,second:()=>PromiseLike<any>)=>{
   const c=await stack.db.connect();
   try{
     await c.query('begin');await first((text,args)=>c.query(text,args));
     let settled=false;const result=Promise.resolve(second()).then(value=>({value,error:null as any}),error=>({value:null as any,error})).finally(()=>{settled=true;});
     await new Promise(r=>setTimeout(r,300));assert.equal(settled,false,'the second change did not wait for the first');
     await c.query('commit');return await result;
   }catch(e){await c.query('rollback').catch(()=>{});throw e;}finally{c.release();}
 };
 const as=(id:string)=>[`select set_config('request.jwt.claims',$1,true)`,[JSON.stringify({sub:id,role:'authenticated'})]] as const;
 await test('approval, permission and results are serialised with deletion and revocation',async()=>{
   const gone=await newTask();
   const late=await overlap(q=>q("delete from nudge_tasks where workspace_id='agents' and id=$1",[gone]),()=>rpc(owner,'nudge_runner_approve',{...params,p_request:randomUUID(),p_task:gone}));
   assert.match(late.error.message,/must be active/);assert.equal((await rpc(owner,'nudge_runner_jobs',{p_task:gone})).length,0);

   const kept=await newTask(),p_request=randomUUID();
   const removal=await overlap(async q=>{await q(...as(ACCOUNTS.owner.id) as [string,unknown[]]);await q('select public.nudge_runner_approve($1,$2,$3,$4,$5,$6)',[p_request,kept,ACCOUNTS.worker.id,'demo',revision,'quick']);},()=>sql("delete from nudge_tasks where workspace_id='agents' and id=$1",[kept]));
   assert.equal(removal.error,null);assert.equal((await job(p_request)).status,'cancelled');

   const waiting=await started(false);
   const permitted=await overlap(q=>q("delete from nudge_private.memberships where user_id=$1 and workspace_id='agents'",[ACCOUNTS.worker.id]),()=>begin(waiting.ids));
   assert.equal(permitted.value.permitted,false);assert.equal((await job(waiting.p_request)).status,'cancelled');
   await access(true);

   const done=await started();
   const revoked=await overlap(async q=>{await q(...as(ACCOUNTS.worker.id) as [string,unknown[]]);await q('select public.nudge_runner_finish($1,$2,$3,$4)',[done.p_request,done.ids.p_lease,'verified',JSON.stringify(good())]);},()=>access(false));
   assert.equal(revoked.error,null);assert.equal((await job(done.p_request)).status,'verified');
   await access(true);
 });
 const backup=async()=>(await sql(`select jsonb_build_object('tasks',(select jsonb_agg(to_jsonb(t)) from nudge_tasks t where workspace_id='agents'),
   'comments',(select jsonb_agg(to_jsonb(c)) from nudge_comments c where workspace_id='agents')) d`))[0].d;
 await test('restoring a backup cancels active work, keeps true receipts and unmasks forged ones',async()=>{
   const real=await started();await finish(real.ids);
   const active=await started();
   const data=await backup();
   const receipt=data.comments.find((c:any)=>c.request_id==='runner-result:'+real.p_request);
   const [forged,edited]=[randomUUID(),randomUUID()];
   data.comments.push({...receipt,id:forged,request_id:'runner-result:'+randomUUID()},{...receipt,id:edited,request_id:null});
   await rpc(owner,'nudge_replace_workspace',{p_workspace:'agents',p_data:data});
   assert.equal((await receipts(real.p_request))[0].body,receipt.body);
   for(const id of [forged,edited]){const [c]=await sql('select * from nudge_comments where id=$1',[id]);assert.equal(c.request_id,null);assert.equal(c.author_name,'Nudge Runner (copy)');}
   // Same task id, and revision 1 again: the old claim still does not come back.
   assert.equal((await job(active.p_request)).status,'cancelled');await assert.rejects(finish(active.ids),never);
   receipt.body=receipt.body.replace('VERIFIED','FAILED');
   await rpc(owner,'nudge_replace_workspace',{p_workspace:'agents',p_data:data});
   assert.equal((await receipts(real.p_request)).length,0);assert.equal((await job(real.p_request)).status,'verified');
 });
 await test('restores, approvals and results at the same time do not deadlock',async()=>{
   for(let i=0;i<5;i++){
     const running=await started(),fresh=await newTask(),data=await backup();
     const all=await Promise.allSettled([rpc(owner,'nudge_replace_workspace',{p_workspace:'agents',p_data:data}),finish(running.ids),rpc(owner,'nudge_runner_approve',{...params,p_request:randomUUID(),p_task:fresh}),rpc(owner,'nudge_replace_workspace',{p_workspace:'agents',p_data:data})]);
     for(const r of all)if(r.status==='rejected')assert.notEqual(r.reason.code,'40P01',r.reason.message);
     assert.notEqual((await job(running.p_request)).status,'running');
     const orphans=await sql("select 1 from nudge_private.runner_jobs j where status in ('queued','running') and not exists(select 1 from nudge_tasks t where t.workspace_id=j.workspace_id and t.id=j.task_id and t.revision=j.task_revision)");
     assert.equal(orphans.length,0);
     await sql("update nudge_private.runner_jobs set status='cancelled' where status in ('queued','running')");
   }
 });

 await test('the owner’s list is per task and never drops an active request',async()=>{
   const busy=await newTask(),other=await newTask();
   const active=await approve(busy);await approve(other);
   await sql("insert into nudge_private.runner_jobs(request_id,workspace_id,task_id,task_revision,runner_id,project,revision,profile,status,approved_by,approved_at) select gen_random_uuid(),'agents',$1,1,$2,'demo',$3,'quick','failed',$4,now()+n*interval '1 minute' from generate_series(1,120) n",[busy,ACCOUNTS.worker.id,revision,ACCOUNTS.owner.id]);
   const listed=await rpc(owner,'nudge_runner_jobs',{p_task:busy});
   assert.equal(listed[0].request_id,active);assert.equal(listed.length,51);assert.ok(listed.every((j:any)=>j.task_id===busy));
   assert.equal((await rpc(owner,'nudge_runner_jobs')).filter((j:any)=>j.status==='queued').length,2);
   await assert.rejects(rpc(worker,'nudge_runner_jobs',{p_task:busy}));
   const finished=listed.find((j:any)=>j.status==='failed').request_id;await assert.rejects(rpc(owner,'nudge_runner_cancel',{p_request:finished}),/already finished: failed/);
   // Repeating an approval reports what became of it.
   await rpc(owner,'nudge_runner_cancel',{p_request:active});
   assert.equal((await rpc(owner,'nudge_runner_approve',{...params,p_request:active,p_task:busy})).status,'cancelled');
 });
 await test('deleting the runner’s account cancels its work and keeps the history',async()=>{
   const finished=await started();await finish(finished.ids);
   const running=await started(),queued=await approve(await newTask());
   await sql('delete from auth.users where id=$1',[ACCOUNTS.worker.id]);
   for(const id of [running.p_request,queued]){const j=await job(id);assert.equal(j.status,'cancelled');assert.equal(j.runner_id,null);}
   const kept=await job(finished.p_request);assert.equal(kept.status,'verified');assert.equal(kept.runner_id,null);assert.equal(kept.approved_by,ACCOUNTS.owner.id);
   assert.equal((await receipts(finished.p_request)).length,1);
   // The session outlives the account, its authority does not.
   assert.equal((await begin(running.ids)).permitted,false);await assert.rejects(finish(running.ids),never);
   assert.deepEqual(await rpc(owner,'nudge_runner_list'),[]);
 });
 console.log('Nudge synthetic end-to-end queue verified. No model calls.');
}finally{await stack.stop();await rm(fixture,{recursive:true,force:true});}
