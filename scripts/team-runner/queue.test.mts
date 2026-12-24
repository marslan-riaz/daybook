import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { startStack, ACCOUNTS, PASSWORD } from '../cloud-test/stack.mjs';
import { verify } from './runner.mts';
import { runApprovedOnce, runNextApproved } from './worker.mts';
const here=path.dirname(fileURLToPath(import.meta.url));
const stack=await startStack();
const fixture=await mkdtemp(path.join(here,'queue-fixture-'));
let owner:any, worker:any, member:any, stranger:any, anon:any;
const task=randomUUID(), wrongSpace=randomUUID(), revisionFixture=path.join(fixture,'repo'), runnerRoot=path.join(fixture,'state');
const git=execFileSync('/bin/sh',['-c','command -v git'],{encoding:'utf8'}).trim();
const runGit=(...args:string[])=>execFileSync(git,['-C',revisionFixture,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const auth=async (who:keyof typeof ACCOUNTS)=>{const c=createClient(stack.url,stack.key,{auth:{persistSession:false,autoRefreshToken:false}});const {error}=await c.auth.signInWithPassword({email:ACCOUNTS[who].email,password:PASSWORD});if(error)throw error;return c};
const rpc=async(c:any,name:string,args?:any)=>{const r=await c.rpc(name,args);if(r.error)throw new Error(r.error.message);return r.data};
try {
 [owner,worker,member,stranger]=await Promise.all([auth('owner'),auth('worker'),auth('one'),auth('stranger')]);
 anon=createClient(stack.url,stack.key,{auth:{persistSession:false,autoRefreshToken:false}});
 for(let i=0;i<50;i++){const r=await owner.rpc('nudge_runner_jobs');if(!r.error)break;if(i===49)throw r.error;await new Promise(r=>setTimeout(r,100));}
 await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_granted:true});
 await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.one.id,p_workspace:'agents',p_granted:true});
 await rpc(owner,'nudge_runner_grant',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_enabled:true});
 for(const [id,workspace_id] of [[task,'agents'],[wrongSpace,'personal']]){const {error}=await owner.from('nudge_tasks').insert({workspace_id,id,title:'Synthetic queue task',week_start:'2026-12-21'});if(error)throw error;}
 await mkdir(revisionFixture);await mkdir(runnerRoot);
 runGit('init','-q');runGit('config','user.email','fake@example.test');runGit('config','user.name','Synthetic');
 await writeFile(path.join(revisionFixture,'verify.mjs'),'console.log("QUEUE_SYNTHETIC_OK")');runGit('add','.');runGit('commit','-qm','test');
 const revision=runGit('rev-parse','HEAD');
 const config={git,runRoot:runnerRoot,projects:{demo:{repo:revisionFixture,profiles:{quick:{commands:[{program:process.execPath,args:['verify.mjs'],timeoutMs:10000}]}}}}};
 const request=randomUUID();
 const params={p_request:request,p_task:task,p_runner:ACCOUNTS.worker.id,p_project:'demo',p_revision:revision,p_profile:'quick'};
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
 });
 let claim:any;
 await test('only registered assigned worker atomically claims; duplicate not launched',async()=>{
   await assert.rejects(rpc(member,'nudge_runner_claim',{p_request:request}));
   await assert.rejects(rpc(stranger,'nudge_runner_claim',{p_request:request}));
   const claims=await Promise.all([rpc(worker,'nudge_runner_claim',{p_request:request}),rpc(worker,'nudge_runner_claim',{p_request:request})]);
   assert.equal(claims.filter(c=>c.claimed).length,1);claim=claims.find(c=>c.claimed);
   assert.equal(claim.request.revision,revision);
   assert.equal((await rpc(owner,'nudge_runner_jobs'))[0].lease_token,undefined);
 });
 await test('worker executes approved exact commit and result appears once on original task',async()=>{
   const result=(await verify(config,claim.request)).result;assert.equal(result.status,'verified');assert.match(result.steps[0].stdout,/QUEUE_SYNTHETIC_OK/);
   const evidence={testedRevision:result.testedRevision,steps:result.steps.map(s=>({command:s.command.map(x=>path.basename(x)),exitCode:s.exitCode,timedOut:s.timedOut,durationMs:s.durationMs})),worktreeRemoved:result.worktreeRemoved};
   const finish={p_request:request,p_lease:claim.leaseToken,p_status:result.status,p_evidence:evidence};
   await assert.rejects(rpc(worker,'nudge_runner_finish',{...finish,p_evidence:{...evidence,testedRevision:'0'.repeat(40)}}));
   await assert.rejects(rpc(worker,'nudge_runner_finish',{...finish,p_lease:randomUUID()}));
   assert.equal((await rpc(worker,'nudge_runner_finish',finish)).replayed,false);
   assert.equal((await rpc(worker,'nudge_runner_finish',finish)).replayed,true);
   const comments=await owner.from('nudge_comments').select('body,task_id,request_id').eq('workspace_id','agents').eq('task_id',task);
   assert.equal(comments.data.length,1);
   const forged=await member.from('nudge_comments').insert({workspace_id:'agents',id:randomUUID(),task_id:task,author_kind:'agent',author_name:'fake',body:'VERIFIED',request_id:'runner-result:'+randomUUID()});assert.ok(forged.error);
   const attempted=await member.from('nudge_comments').update({body:'tampered'}).eq('request_id','runner-result:'+request).select();assert.equal(attempted.data?.length??0,0);
   assert.match(comments.data[0].body,/Automated checks \(not independent Codex review\): VERIFIED/);
   const saved=await owner.from('nudge_tasks').select('status').eq('workspace_id','agents').eq('id',task).single();assert.equal(saved.data.status,'pending');
   const denied=await stranger.from('nudge_comments').select('body').eq('task_id',task);assert.equal(denied.data.length,0);
 });
 await test('real worker adapter claims, verifies and reports without manual handoff',async()=>{
   const workerRequest=randomUUID();await rpc(owner,'nudge_runner_approve',{...params,p_request:workerRequest});
   const result=await runNextApproved(worker,config);
   assert.equal(result.status,'verified');assert.equal(result.testedRevision,revision);
   const again=await runApprovedOnce(worker,workerRequest,config);assert.equal(again.replayed,true);
   const comments=await owner.from('nudge_comments').select('request_id').eq('workspace_id','agents').eq('task_id',task);
   assert.equal(comments.data.filter((c:any)=>c.request_id==='runner-result:'+workerRequest).length,1);
 });
 await test('revocation blocks claim even after approval, owner can cancel queued job',async()=>{
   const second=randomUUID();await rpc(owner,'nudge_runner_approve',{...params,p_request:second});
   await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_granted:false});
   await assert.rejects(rpc(worker,'nudge_runner_claim',{p_request:second}));
   assert.equal((await rpc(owner,'nudge_runner_cancel',{p_request:second})).status,'cancelled');
 });
 await test('changed ticket blocks stale approval; hard task replacement cancels active job without deleting history',async()=>{
   await rpc(owner,'nudge_access_set',{p_user:ACCOUNTS.worker.id,p_workspace:'agents',p_granted:true});
   const changed=randomUUID();await rpc(owner,'nudge_runner_approve',{...params,p_request:changed});
   const updated=await owner.from('nudge_tasks').update({title:'Updated by owner'}).eq('workspace_id','agents').eq('id',task);if(updated.error)throw updated.error;
   assert.equal((await rpc(worker,'nudge_runner_claim',{p_request:changed})).status,'blocked');
   const otherTask=randomUUID();
   const inserted=await owner.from('nudge_tasks').insert({workspace_id:'agents',id:otherTask,title:'Synthetic restore task',week_start:'2026-12-21'});if(inserted.error)throw inserted.error;
   const restore=randomUUID();await rpc(owner,'nudge_runner_approve',{...params,p_request:restore,p_task:otherTask});
   await stack.db.query('delete from nudge_tasks where workspace_id=$1 and id=$2',['agents',otherTask]);
   const jobs=await rpc(owner,'nudge_runner_jobs');assert.equal(jobs.find((j:any)=>j.request_id===restore).status,'cancelled');
 });
 console.log('Nudge synthetic end-to-end queue verified. No model calls.');
}finally{await stack.stop();await rm(fixture,{recursive:true,force:true});}
