// One-shot authenticated runner adapter. Supply a separate, scoped signed-in Supabase client.
// No credentials are read from Nudge tickets. This pilot is not enabled against production.
import path from 'node:path';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { verify, type Config, type Request, type Result } from './runner.mts';
interface RpcClient { rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:any;error:null|{message:string}}> }
interface Claim { status:string;claimed:boolean;leaseToken?:string;leaseUntil?:string;request?:Request }
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rpc=async(client:RpcClient,name:string,args:Record<string,unknown>)=>{const {data,error}=await client.rpc(name,args);if(error)throw new Error(error.message);return data;};
function evidenceFor(r:Result){
 return {testedRevision:r.testedRevision??null,profile:r.request.profile,
  steps:r.steps.map((s,i)=>({step:i+1,program:path.basename(s.command[0]),exitCode:s.exitCode,timedOut:s.timedOut,durationMs:s.durationMs})),
  worktreeRemoved:r.worktreeRemoved??null,
  // Never send raw stdout/stderr, filesystem paths, tokens or arbitrary external instructions.
  reason:r.status==='verified'?null:r.steps.some(s=>s.timedOut)?'registered test timed out':r.status==='failed'?'registered test failed':'verification blocked; review local receipt'};
}
export async function runApprovedOnce(client:RpcClient,requestId:string,config:Config){
 if(!uuid.test(requestId))throw new Error('Invalid approved request ID.');
 const dir=path.join(config.runRoot,'claims');await mkdir(dir,{recursive:true,mode:0o700});
 const file=path.join(dir,requestId+'.json');
 const delivered=path.join(dir,requestId+'.delivered');
 try { const receipt=JSON.parse(await readFile(delivered,'utf8')); return {...receipt,replayed:true}; } catch(e:any){if(e.code!=='ENOENT')throw e;}
 let data:Claim;
 try{data=JSON.parse(await readFile(file,'utf8'))}catch(e:any){
  if(e.code!=='ENOENT')throw e;
  data=await rpc(client,'nudge_runner_claim',{p_request:requestId});
  if(!data.claimed)return {status:data.status,claimed:false};
  if(!data.request||!data.leaseToken||data.request.requestId!==requestId)throw new Error('Malformed server approval.');
  const temp=file+'.'+process.pid+'.tmp';await writeFile(temp,JSON.stringify(data),{mode:0o600});await rename(temp,file);
 }
 if(!data.request||!data.leaseToken||data.request.requestId!==requestId)throw new Error('Invalid stored claim.');
 if(!data.leaseUntil||Date.parse(data.leaseUntil)<=Date.now())return {status:'blocked',claimed:false,reason:'Lease expired; owner review required.'};
 const {result}=await verify(config,data.request);
 if(result.status==='running')return {status:'running',claimed:false};
 const finish=await rpc(client,'nudge_runner_finish',{p_request:requestId,p_lease:data.leaseToken,p_status:result.status,p_evidence:evidenceFor(result)});
 const receipt={status:finish.status,replayed:finish.replayed,requestId,testedRevision:result.testedRevision??null};
 const temp=delivered+'.'+process.pid+'.tmp'; await writeFile(temp,JSON.stringify(receipt),{mode:0o600});await rename(temp,delivered);
 await unlink(file).catch((e:any)=>{if(e.code!=='ENOENT')throw e;});
 return receipt;
}

export async function runNextApproved(client:RpcClient,config:Config){
 const dir=path.join(config.runRoot,'claims');await mkdir(dir,{recursive:true,mode:0o700});
 // Retry an undelivered receipt before claiming another job. Expired claims require owner review.
 const files=await readdir(dir);const pending=files.find(f=>f.endsWith('.json')&&uuid.test(f.slice(0,-5))&&!files.includes(f.slice(0,-5)+'.delivered'));
 if(pending){
  const id=pending.slice(0,-5);
  const status=await rpc(client,'nudge_runner_state',{p_request:id});
  if(status==='cancelled'){await unlink(path.join(dir,pending));}
  else {if(!status)throw new Error('Runner no longer authorized.');return runApprovedOnce(client,id,config);}
 }
 const requestId=await rpc(client,'nudge_runner_next',{});
 if(!requestId)return {status:'waiting',claimed:false};
 return runApprovedOnce(client,requestId,config);
}
