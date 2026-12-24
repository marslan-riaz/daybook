/** Nudge Team: local, one-shot deterministic verification pilot. No AI calls. */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Profile { commands: { program: string; args: string[]; timeoutMs: number }[] }
export interface Project { repo: string; profiles: Record<string, Profile> }
export interface Config { projects: Record<string, Project>; runRoot: string; git: string }
export interface Request { version: 1; ticketId: string; requestId: string; project: string; revision: string; profile: string; approval: 'approved' }
interface Step { command: string[]; exitCode: number | null; timedOut: boolean; stdout: string; stderr: string; durationMs: number }
export interface Result { version: 1; request: Request; status: 'running' | 'verified' | 'failed' | 'blocked'; startedAt: string; finishedAt?: string; testedRevision?: string; steps: Step[]; reason?: string; worktreeRemoved?: boolean }
const isId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(s);
const own = <T>(o: Record<string,T>, key: string): T | undefined => Object.hasOwn(o,key) ? o[key] : undefined;
const sha = (r: Request) => createHash('sha256').update(JSON.stringify([r.version,r.ticketId,r.requestId,r.project,r.revision,r.profile,r.approval])).digest('hex');
const env = () => ({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' });
async function command(program: string, args: string[], cwd: string, timeoutMs: number): Promise<Step> {
  const started = Date.now();
  return new Promise(resolve => {
    let stdout='', stderr='', timedOut=false, done=false;
    const child = spawn(program,args,{cwd,env:env(),stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32',shell:false});
    // Never retain unbounded output; this is synthetic-only and has no credential environment.
    child.stdout?.on('data', c => { stdout=(stdout+c.toString()).slice(-20000); });
    child.stderr?.on('data', c => { stderr=(stderr+c.toString()).slice(-20000); });
    const complete=(exitCode: number|null)=>{ if(done)return; done=true; clearTimeout(timer); resolve({command:[program,...args],exitCode,timedOut,stdout,stderr,durationMs:Date.now()-started}); };
    const timer=setTimeout(()=>{timedOut=true; try{ if(child.pid && process.platform!=='win32') process.kill(-child.pid,'SIGKILL'); else child.kill('SIGKILL'); }catch{child.kill('SIGKILL');}},timeoutMs);
    child.on('error',e=>{stderr=(stderr+'\n'+e.message).slice(-20000);complete(null)});
    child.on('close',code=>complete(code));
  });
}
function validRequest(value: unknown): value is Request {
  const r=value as Request;
  return !!r && r.version===1 && isId(r.ticketId) && isId(r.requestId) && isId(r.project) && isId(r.profile) && typeof r.revision==='string' && /^[0-9a-f]{40}$/.test(r.revision) && r.approval==='approved' && Object.keys(r).length===7;
}
async function persist(dir: string, record: Result) {
  const filename=path.join(dir,'result.json'); const tmp=path.join(dir,`result-${process.pid}.tmp`);
  await writeFile(tmp,JSON.stringify(record,null,2)+'\n',{mode:0o600}); await rename(tmp,filename);
}
function validateProfile(profile: Profile) {
  return Array.isArray(profile.commands) && profile.commands.length>0 && profile.commands.length<=12 && profile.commands.reduce((total,c)=>total+c.timeoutMs,0)<=1200000 && profile.commands.every(c=>path.isAbsolute(c.program)&&Array.isArray(c.args)&&c.args.every(a=>typeof a==='string'&&a.length<=4096)&&Number.isInteger(c.timeoutMs)&&c.timeoutMs>0&&c.timeoutMs<=600000);
}
export async function verify(config: Config, input: unknown): Promise<{replayed:boolean; result:Result}> {
  if(!validRequest(input)) throw new Error('Rejected: invalid or unapproved request.');
  const request=input; const root=await realpath(config.runRoot);
  const state=path.join(root,'runs'); await mkdir(state,{recursive:true,mode:0o700});
  const claim=path.join(state,request.requestId);
  const record:Result={version:1,request,status:'running',startedAt:new Date().toISOString(),steps:[]};
  // Exclusive directory creation claims exactly one execution per request on this host.
  try{await mkdir(claim,{mode:0o700});}catch(e:any){if(e.code!=='EEXIST')throw e; try{const prior=JSON.parse(await readFile(path.join(claim,'result.json'),'utf8')) as Result; if(sha(prior.request)!==sha(request))throw new Error('Rejected: existing request ID has different immutable fields.'); return {replayed:true,result:prior};}catch(e:any){if(e.code==='ENOENT')throw new Error('Request claim already exists; review its state. It will not be rerun automatically.');throw e;}}
  await persist(claim,record); let work: string|undefined;
  try {
    const project=own(config.projects,request.project);
    const profile=project && own(project.profiles,request.profile);
    if(!project||!profile||!validateProfile(profile))throw new Error('Project/profile is not locally registered.');
    if(!path.isAbsolute(config.git))throw new Error('Git executable must be locally registered by absolute path.');
    const repo=await realpath(project.repo); if(!(await stat(repo)).isDirectory())throw new Error('Registered repo is not a directory.');
    const top=await command(config.git,['-C',repo,'rev-parse','--show-toplevel'],root,10000);
    if(top.exitCode!==0||await realpath(top.stdout.trim())!==repo)throw new Error('Registered repository is not the Git root.');
    const revision=await command(config.git,['-C',repo,'rev-parse','--verify',request.revision+'^{commit}'],root,10000);
    if(revision.exitCode!==0||revision.stdout.trim()!==request.revision)throw new Error('Approved commit is missing or invalid.');
    // Fresh clone isolates generated files and avoids modifying the active checkout. No remote fetch.
    work=await mkdtemp(path.join(root,'checkout-'));
    const clone=await command(config.git,['clone','--no-local','--no-checkout','--',repo,path.join(work,'repo')],root,120000);
    if(clone.exitCode!==0)throw new Error('Isolated checkout preparation failed: '+clone.stderr);
    const checkout=path.join(work,'repo');
    const detached=await command(config.git,['-C',checkout,'checkout','--detach',request.revision],root,30000);
    if(detached.exitCode!==0)throw new Error('Approved commit not reachable in isolated checkout.');
    const actual=await command(config.git,['-C',checkout,'rev-parse','HEAD'],root,10000);
    if(actual.exitCode!==0||actual.stdout.trim()!==request.revision)throw new Error('Revision mismatch.');
    record.testedRevision=actual.stdout.trim();
    for(const c of profile.commands){const step=await command(c.program,c.args,checkout,c.timeoutMs);record.steps.push(step);await persist(claim,record);if(step.timedOut||step.exitCode===null){record.status='blocked';record.reason=step.timedOut?'Test timed out.':'Test executable unavailable.';break;}if(step.exitCode!==0){record.status='failed';record.reason='Registered test command failed.';break;}}
    if(record.status==='running')record.status='verified';
  }catch(e){record.status='blocked';record.reason=e instanceof Error?e.message:String(e);}
  finally{if(work){try{await rm(work,{recursive:true,force:true});record.worktreeRemoved=true;}catch{record.status='blocked';record.reason='Isolated checkout cleanup failed.';record.worktreeRemoved=false;}}record.finishedAt=new Date().toISOString();await persist(claim,record);}
  return {replayed:false,result:record};
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if(process.argv.length!==4)throw new Error('Usage: node runner.mts local-config.json approved-request.json');
    const config=JSON.parse(await readFile(process.argv[2],'utf8')) as Config;
    const request=JSON.parse(await readFile(process.argv[3],'utf8'));
    const receipt=await verify(config,request);console.log(JSON.stringify(receipt,null,2));
    if(receipt.result.status!=='verified')process.exitCode=2;
  }catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=2;}
}
