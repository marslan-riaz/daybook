import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VERIFIED_BACKENDS, type IsolationBackend } from './isolation.mts';
import { openLiveSession, parseLiveConfig } from './live.mts';
import { verify, type Config, type Request, type VerifyOptions } from './runner.mts';
import { markSynthetic, unconfined } from './testing/unconfined.mts';
const here=path.dirname(fileURLToPath(import.meta.url));
const git=execFileSync('/bin/sh',['-c','command -v git'],{encoding:'utf8'}).trim();
const runGit=(repo:string,...args:string[])=>execFileSync(git,['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const fixture=await mkdtemp(path.join(tmpdir(),'nudge-team-fixture-'));
const repo=path.join(fixture,'repo'), runRoot=path.join(fixture,'runner'), workRoot=path.join(fixture,'work');
for(const dir of [repo,runRoot,workRoot])await mkdir(dir);
await markSynthetic(fixture);
runGit(repo,'init','-q');runGit(repo,'config','user.email','synthetic@example.invalid');runGit(repo,'config','user.name','Synthetic');
await writeFile(path.join(repo,'check.mjs'),`import {writeFileSync} from 'node:fs'; writeFileSync('generated.txt','isolated'); console.log('SYNTHETIC_CHECK_OK')`);
runGit(repo,'add','check.mjs');runGit(repo,'commit','-qm','synthetic project');const revision=runGit(repo,'rev-parse','HEAD');
await writeFile(path.join(repo,'untracked.txt'),'must not be copied');
const ran=path.join(fixture,'ran.txt'), late=path.join(fixture,'late.txt');
const node=(script:string,timeoutMs=10000)=>({commands:[{program:process.execPath,args:['-e',script],timeoutMs}]});
const background=`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(`setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(late)},'x'),1500)`)}],{stdio:'ignore'}).unref()`;
const config:Config={git,runRoot,workRoot,projects:{demo:{repo,profiles:{
  quick:{commands:[{program:process.execPath,args:['check.mjs'],timeoutMs:10000},...node('if(require("fs").existsSync("untracked.txt"))process.exit(8)').commands]},
  fail:node('process.exit(7)'),timeout:node('setInterval(()=>{},100)',300),
  mark:node(`require('fs').writeFileSync(${JSON.stringify(ran)},'x')`),background:node(background),
}}}};
const options:VerifyOptions={isolation:unconfined,authorize:async()=>({permitted:true})};
const req=(id:string,changes:Partial<Request>={}):Request=>({version:1,ticketId:'nudge-synthetic',requestId:id,project:'demo',revision,profile:'quick',approval:'approved',...changes});

test('exact approved revision in fresh checkout; source and untracked file untouched',async()=>{const r=await verify(config,req('success'),options); assert.equal(r.result.status,'verified');assert.equal(r.result.testedRevision,revision);assert.match(r.result.steps[0].stdout,/SYNTHETIC_CHECK_OK/);assert.equal(r.result.worktreeRemoved,true);assert.equal(await readFile(path.join(repo,'untracked.txt'),'utf8'),'must not be copied');assert.equal(runGit(repo,'status','--porcelain'),'?? untracked.txt');assert.deepEqual(await readdir(workRoot),[]);});
test('duplicate request is replayed; modified duplicate rejected',async()=>{const a=await verify(config,req('duplicate'),options);const b=await verify(config,req('duplicate'),options);assert.equal(a.replayed,false);assert.equal(b.replayed,true);assert.deepEqual(a.result,b.result);await assert.rejects(verify(config,req('duplicate',{profile:'fail'}),options),/different immutable/);});
test('unapproved, extra command, project and stale revision cannot execute',async()=>{await assert.rejects(verify(config,{...req('unapproved'),approval:'pending'},options),/unapproved/);await assert.rejects(verify(config,{...req('extra'),command:'echo evil'},options),/invalid/);const a=await verify(config,req('bad-project',{project:'unknown'}),options);assert.equal(a.result.status,'blocked');assert.equal(a.result.steps.length,0);const b=await verify(config,req('bad-sha',{revision:'0'.repeat(40)}),options);assert.equal(b.result.status,'blocked');assert.equal(b.result.steps.length,0);});
test('failed and timed-out commands are correctly recorded',async()=>{const a=await verify(config,req('fail',{profile:'fail'}),options);assert.equal(a.result.status,'failed');assert.equal(a.result.steps[0].exitCode,7);const b=await verify(config,req('timeout',{profile:'timeout'}),options);assert.equal(b.result.status,'blocked');assert.equal(b.result.steps[0].timedOut,true);assert.equal(b.result.worktreeRemoved,true);});
test('concurrent duplicate claims execute at most once',async()=>{const results=await Promise.allSettled([verify(config,req('race'),options),verify(config,req('race'),options)]);const executed=results.filter(r=>r.status==='fulfilled'&&!r.value.replayed);assert.equal(executed.length,1);const saved=await verify(config,req('race'),options);assert.equal(saved.replayed,true);assert.equal(saved.result.status,'verified');});

test('permission is asked after the checkout and its refusal, failure or absence runs nothing',async()=>{
  const refused=await verify(config,req('refused',{profile:'mark'}),{...options,authorize:async needed=>{assert.equal(needed,70);assert.equal((await readdir(workRoot)).length,1);return {permitted:false,reason:'not_authorized'};}});
  assert.equal(refused.result.status,'blocked');assert.equal(refused.result.denied,'not_authorized');assert.equal(refused.result.steps.length,0);
  const lost=await verify(config,req('lost',{profile:'mark'}),{...options,authorize:async()=>{throw new Error('offline');}});
  assert.equal(lost.result.status,'blocked');assert.equal(lost.result.denied,undefined);
  await assert.rejects(verify(config,req('unasked',{profile:'mark'}),{isolation:unconfined} as VerifyOptions),/no authorization/);
  assert.equal(existsSync(ran),false);assert.deepEqual(await readdir(workRoot),[]);
});
test('background children in the same process group do not outlive their command',async()=>{
  const r=await verify(config,req('background',{profile:'background'}),options);assert.equal(r.result.status,'verified');
  await new Promise(done=>setTimeout(done,2500));assert.equal(existsSync(late),false);
});

const claimsEverything:IsolationBackend={id:'pretend-sandbox',kind:'os-enforced',probe:async()=>({networkDenied:true,deniedPathsUnreachable:true,outsideWritesDenied:true,descendantsTerminated:true}),run:async()=>{throw new Error('must not run');}};
test('no backend is verified, so none but the synthetic one is accepted, and only beside its marker',async()=>{
  assert.deepEqual([...VERIFIED_BACKENDS],[]);assert.ok(Object.isFrozen(VERIFIED_BACKENDS));
  await assert.rejects(verify(config,req('none'),{...options,isolation:undefined as unknown as IsolationBackend}),/No verified isolation/);
  await assert.rejects(verify(config,req('pretend'),{...options,isolation:claimsEverything}),/No verified isolation/);
  const plain=await mkdtemp(path.join(tmpdir(),'nudge-team-unmarked-'));
  try{
    for(const dir of ['runner','work'])await mkdir(path.join(plain,dir));
    const real={...config,runRoot:path.join(plain,'runner'),workRoot:path.join(plain,'work')};
    await assert.rejects(verify(real,req('unmarked'),options),/limited to synthetic/);
    await markSynthetic(plain);
    // The marker covers its own folder only: a repository elsewhere is still refused.
    const outside=await verify(real,req('outside',{profile:'mark'}),options);
    assert.equal(outside.result.status,'blocked');assert.match(outside.result.reason!,/limited to synthetic/);assert.equal(existsSync(ran),false);
  }finally{await rm(plain,{recursive:true,force:true});}
});
test('worker state, checkouts and the repository must be apart',async()=>{
  const nested=path.join(runRoot,'nested');await mkdir(nested);
  await assert.rejects(verify({...config,workRoot:nested},req('nested'),options),/separate folders/);
  await assert.rejects(verify({...config,workRoot:runRoot},req('same'),options),/separate folders/);
  const inside=path.join(repo,'state');await mkdir(inside);
  try{const r=await verify({...config,workRoot:inside},req('inside'),options);assert.equal(r.result.status,'blocked');assert.match(r.result.reason!,/apart/);}
  finally{await rm(inside,{recursive:true});}
});

const REF='abcdefghijklmnopqrst';
const live=()=>({allowLive:true,endpoint:`https://${REF}.supabase.co`,expectedProjectRef:REF,publishableKey:'sb_publishable_synthetic',runnerEmail:'runner@example.invalid',keychainService:'NudgeTeamRunner',git,runRoot,workRoot,projects:{demo:{repo,profiles:{quick:node('0')}}}}) as Record<string,unknown>;
test('live configuration is strict, and nothing invalid or unisolated reaches the credential',async()=>{
  assert.equal(parseLiveConfig(live()).allowLive,true);
  let reads=0;const password=()=>{reads+=1;return 'synthetic';};
  const bad:Record<string,unknown>[]=[
    ...['true',1,false,null].map(allowLive=>({allowLive})),
    ...['http://'+REF+'.supabase.co',`https://${REF}.supabase.co/`,`https://${REF}.supabase.co:444`,`https://${REF}.supabase.co:443`,`https://a@${REF}.supabase.co`,`https://${REF}.supabase.co?x`,`https://${REF}.supabase.co#x`,`https://${REF}.supabase.co.example.invalid`,`https://${REF.toUpperCase()}.supabase.co`,'https://bbbbbbbbbbbbbbbbbbbb.supabase.co','nonsense',null].map(endpoint=>({endpoint})),
    {expectedProjectRef:'x.example.invalid/?',endpoint:'https://x.example.invalid/?.supabase.co'},{expectedProjectRef:'short',endpoint:'https://short.supabase.co'},
    ...['sb_secret_synthetic000','eyJhbGciOiJIUzI1NiJ9.e30.x','sb_publishable_','sb_publishable_synthetic\nx',''].map(publishableKey=>({publishableKey})),
    {runnerEmail:'-w@example.invalid'},{runnerEmail:'none'},{keychainService:'login'},{git:'git'},{runRoot:'state'},{workRoot:undefined},{projects:{}},{projects:{demo:{repo,profiles:{quick:{commands:[]}}}}},{password:'x'},
  ];
  for(const change of bad){
    assert.throws(()=>parseLiveConfig({...live(),...change}),/Live configuration refused/,JSON.stringify(change));
    await assert.rejects(openLiveSession({...live(),...change},claimsEverything,password),/Live configuration refused/);
  }
  for(const value of [null,[],'x'])assert.throws(()=>parseLiveConfig(value),/refused/);
  assert.throws(()=>parseLiveConfig({...live(),publishableKey:'sb_secret_synthetic000'}),e=>!String(e).includes('synthetic000'));
  for(const backend of [undefined,unconfined,claimsEverything])await assert.rejects(openLiveSession(live(),backend,password),/verified isolation/);
  assert.equal(reads,0);
});
test('the command lines stay disabled even with a valid live configuration',async()=>{
  const file=path.join(fixture,'live.json');await writeFile(file,JSON.stringify(live()));
  for(const args of [['worker-cli.mts',file,'--live-once'],['worker-cli.mts',path.join(fixture,'absent.json'),'--live-once'],['runner.mts',file,file]]){
    const r=spawnSync(process.execPath,[path.join(here,args[0]),...args.slice(1)],{encoding:'utf8'});
    assert.equal(r.status,2,r.stderr);assert.match(r.stderr,/disabled/);assert.equal(r.stdout,'');
  }
});
test.after(async()=>{await rm(fixture,{recursive:true,force:true});});
