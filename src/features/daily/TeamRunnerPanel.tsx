import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAccountStore } from '@/stores/accountStore';
import type { CloudIdentity } from '@/data/hosted';
import type { RunnerGrant, RunnerJob } from '@/data/runnerOwner';
import type { Task } from '@/domain/types';

const tag=/^[A-Za-z0-9_-]{1,80}$/;
const field='w-full rounded-[7px] border border-line bg-panel px-3 py-2 text-[13px] text-text';
export function TeamRunnerPanel({task}:{task:Task}) {
  const account=useAccountStore(s=>s.account);
  const api=account?.runnerOwner;
  const [identities,setIdentities]=useState<CloudIdentity[]>([]);
  const [grants,setGrants]=useState<RunnerGrant[]>([]);
  const [jobs,setJobs]=useState<RunnerJob[]>([]);
  const [runner,setRunner]=useState('');
  const [project,setProject]=useState('daybook');
  const [profile,setProfile]=useState('unit');
  const [revision,setRevision]=useState('');
  /** The task whose queue is shown; anything loaded for another task is not. */
  const [loaded,setLoaded]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [stale,setStale]=useState(false);
  const [notice,setNotice]=useState('');
  const lock=useRef(false);
  const latest=useRef(0);
  const request=useRef<{fingerprint:string;id:string}|null>(null);
  const refresh=useCallback(async()=>{
    if(!account?.isOwner||!api)return;
    const turn=++latest.current;
    try{
      const [members,registered,queue]=await Promise.all([account.listIdentities(),api.list(),api.jobs(task.id)]);
      if(turn!==latest.current)return;
      setIdentities(members.filter(x=>!x.isOwner&&x.workspaces.length===1&&x.workspaces[0]==='agents'));
      setGrants(registered);setJobs(queue);setLoaded(task.id);setStale(false);
    }catch{if(turn===latest.current)setStale(true);}
  },[account,api,task.id]);
  useEffect(()=>{setError('');setNotice('');void refresh();},[refresh]);
  if(!account?.isOwner||!api)return null;
  const ready=loaded===task.id;
  const chosen=identities.find(x=>x.userId===runner);
  const authorized=grants.some(x=>x.userId===runner);
  const pending=jobs.some(x=>x.status==='queued'||x.status==='running');
  const valid=Boolean(ready&&!stale&&chosen&&authorized&&tag.test(project)&&tag.test(profile)&&/^[0-9a-f]{40}$/.test(revision)&&task.status==='pending'&&!pending);
  const action=async(fn:()=>Promise<string>)=>{
    if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');
    try{setNotice(await fn());}
    catch(e){setError(e instanceof Error?e.message:'Runner action could not be confirmed. Refresh before retrying.');}
    // Also after an error: the action may have gone through with only its answer lost.
    finally{await refresh();lock.current=false;setBusy(false);}
  };
  const approve=()=>void action(async()=>{
    if(!valid)throw new Error('Choose a registered runner and exact revision.');
    const fingerprint=JSON.stringify([task.id,runner,project,revision,profile]);
    if(!request.current||request.current.fingerprint!==fingerprint)request.current={fingerprint,id:crypto.randomUUID()};
    const status=await api.approve({requestId:request.current.id,taskId:task.id,runnerId:runner,project,revision,profile});
    request.current=null;
    return status==='queued'?'Approved and queued. An online runner must claim it.':`This request was already recorded. Its status is ${status}.`;
  });
  return <section aria-label="Nudge Team verification" className="flex flex-col gap-3 rounded-[8px] border border-line p-4">
    <div className="flex items-center justify-between gap-2"><h3 className="m-0 font-semibold">Nudge Team verification</h3><Button size="sm" disabled={busy} onClick={()=>void refresh()}>Refresh</Button></div>
    <p className="m-0 text-[13px] text-muted">Owner-approved automated checks on an exact commit. No prompts, model calls or merge in this pilot.</p>
    {error?<p role="alert" className="m-0 text-[13px] text-urg">{error}</p>:null}
    {stale?<p role="alert" className="m-0 text-[13px] text-urg">{ready?'The queue could not be refreshed, so what is shown may be out of date. Refresh before approving anything.':'The runner queue is not available or access was revoked.'}</p>:null}
    {notice?<p role="status" className="m-0 text-[13px]">{notice}</p>:null}
    {ready?<><label className="grid gap-1 text-[13px]">Runner account<select className={field} value={runner} onChange={e=>setRunner(e.target.value)} disabled={busy}><option value="">Choose Agents-only account</option>{identities.map(x=><option key={x.userId} value={x.userId}>{x.email}</option>)}</select></label>
      {chosen&&!authorized?<Button size="sm" disabled={busy} onClick={()=>void action(async()=>{await api.grant(runner,true);return 'Runner account registered.';})}>Register this runner</Button>:null}
      {chosen&&authorized?<Button size="sm" variant="ghost" disabled={busy} onClick={()=>void action(async()=>{await api.grant(runner,false);return 'Runner removed. Its unfinished requests were cancelled.';})}>Revoke runner registration</Button>:null}
      <div className="grid gap-2 md:grid-cols-2"><label className="grid gap-1 text-[13px]">Registered project key<input className={field} value={project} onChange={e=>setProject(e.target.value)} disabled={busy}/></label><label className="grid gap-1 text-[13px]">Registered test profile<input className={field} value={profile} onChange={e=>setProfile(e.target.value)} disabled={busy}/></label></div>
      <label className="grid gap-1 text-[13px]">Exact commit (40 characters)<input className={field} value={revision} onChange={e=>setRevision(e.target.value.trim().toLowerCase())} disabled={busy}/></label>
      <Button variant="primary" disabled={!valid||busy} onClick={approve}>Approve automated checks</Button>
      {pending?<p className="m-0 text-[13px] text-muted">A request is queued or running. Refresh to see progress.</p>:null}
      {jobs.map(job=><div key={job.request_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2"><div className="min-w-0 text-[13px]"><strong>{job.lease_expired?'no result in time':job.status}</strong> · {job.project}/{job.profile} · <code>{job.revision.slice(0,12)}</code></div>{job.status==='queued'||job.lease_expired?<Button size="sm" disabled={busy} onClick={()=>void action(async()=>`Request ${await api.cancel(job.request_id)}.`)}>Cancel request</Button>:null}</div>)}
    </>:null}
  </section>;
}
