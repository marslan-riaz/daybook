// Docker candidate: trusted synthetic probes only, deliberately NOT registered as a verified backend.
// Docker Desktop uses a Linux VM; this does not support Tauri/macOS-native tests.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const IMAGE='docker.io/library/node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
const LIMIT=20000;
const MEMORY=256*1024*1024;
const PIDS=64;
const CPU=500_000_000;
export type DockerProbeConfig={docker:string;socket:string;configDir:string};
interface Outcome { exitCode:number|null;timedOut:boolean;stdout:string;stderr:string;durationMs:number }
const pass=(text:unknown)=>{if(typeof text!=='string'||text.length===0)throw Error('Missing Docker path');return text};
async function validated(config:DockerProbeConfig) {
  const docker=await realpath(pass(config.docker));if(!path.isAbsolute(docker)||!(await stat(docker)).isFile())throw Error('Docker executable invalid');
  const socket=pass(config.socket);
  if(!path.isAbsolute(socket)||!(await stat(socket)).isSocket())throw Error('A local Unix Docker socket is required');
  const configDir=await realpath(pass(config.configDir));if(!(await stat(configDir)).isDirectory())throw Error('Private local config folder required');
  return {docker,socket,configDir};
}
async function invoke(config:DockerProbeConfig,args:string[],timeoutMs:number,input?:Buffer):Promise<Outcome>{
 const started=Date.now();
 return new Promise(resolve=>{
  let stdout='',stderr='',timedOut=false,done=false;let grace:NodeJS.Timeout|undefined;
  // Explicit local socket and empty, test-specific Docker config: no remote context, no credential helper.
  const c=spawn(config.docker,['--config',config.configDir,'--host','unix://'+config.socket,...args],{
    cwd:config.configDir,env:{PATH:'/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin',LANG:'C.UTF-8'},stdio:[input?'pipe':'ignore','pipe','pipe'],detached:true,shell:false
  });
  c.stdout.on('data',b=>{stdout=(stdout+b.toString()).slice(-LIMIT)});c.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-LIMIT)});
  if(input){c.stdin?.on('error',()=>{}); c.stdin?.end(input);}
  const finish=(exitCode:number|null)=>{if(done)return;done=true;clearTimeout(timer);if(grace)clearTimeout(grace);resolve({exitCode,timedOut,stdout,stderr,durationMs:Date.now()-started});};
  const timer=setTimeout(()=>{timedOut=true;try{if(c.pid)process.kill(-c.pid,'SIGKILL');}catch{};grace=setTimeout(()=>{c.stdout.destroy();c.stderr.destroy();finish(null)},2000)},timeoutMs);
  c.on('error',e=>{stderr=String(e);finish(null)});c.on('close',finish);
 });
}
const requireOk=(r:Outcome,description:string)=>{if(r.exitCode!==0||r.timedOut)throw Error(description+': '+r.stderr.slice(-300));return r.stdout.trim()};
interface ProbeResult extends Outcome {containerRemoved:boolean;policyChecked:boolean;containerId:string}
/** Trusted developer-only synthetic program, not sourced from any ticket or repository. */
export async function runSyntheticNode(configIn:DockerProbeConfig,program:string,args:string[]=[],timeoutMs=12000):Promise<ProbeResult>{
 if(typeof program!=='string'||program.length>16000||!args.every(x=>typeof x==='string'&&x.length<4096)||timeoutMs<100||timeoutMs>60000)throw Error('Invalid probe input');
 const config=await validated(configIn);const name='nudge-probe-'+randomUUID();let containerId='',result:Outcome|undefined;let policyChecked=false,containerRemoved=false;
 try{
  // No mounts from the host, no Docker socket, no credentials, no ports and no remote pulls.
  // Only the container's discardable /work directory is writable for the probe.
  const create=await invoke(config,['container','create','--name',name,'--pull','never','--network','none','--read-only','--user','1000:1000','--cap-drop','ALL','--security-opt','no-new-privileges:true','--cpus','0.5','--memory','256m','--memory-swap','256m','--pids-limit','64','--tmpfs','/work:rw,nosuid,nodev,size=64m,mode=1777','--workdir','/work','--env','HOME=/work','--env','TMPDIR=/work','--entrypoint','node',IMAGE,'-e',program,'--',...args],15000);
  containerId=requireOk(create,'Create isolated probe');if(!/^[a-f0-9]{64}$/.test(containerId))throw Error('Docker did not return a container id');
  const inspected=JSON.parse(requireOk(await invoke(config,['container','inspect',containerId],10000),'Inspect probe'))[0];
  const h=inspected.HostConfig,c=inspected.Config;
  const mounts=inspected.Mounts??[];
  if(inspected.Id!==containerId||c.User!=='1000:1000'||!h.ReadonlyRootfs||h.NetworkMode!=='none'||h.Privileged||
     !(h.CapDrop??[]).includes('ALL')||!(h.SecurityOpt??[]).includes('no-new-privileges:true')||
     h.NanoCpus!==CPU||h.Memory!==MEMORY||h.MemorySwap!==MEMORY||h.PidsLimit!==PIDS||h.PidMode==='host'||
     (h.Binds??[]).length>0||Object.keys(h.PortBindings??{}).length>0||(h.Devices??[]).length>0||
     mounts.some((m:any)=>m.Type!=='tmpfs'||m.Destination!=='/work')||Object.keys(h.Tmpfs??{}).join(',')!=='/work')throw Error('Docker effective policy mismatch; refused to start');
  policyChecked=true;
  result=await invoke(config,['container','start','--attach',containerId],timeoutMs);
 }finally{
  // The unique name is generated for this invocation. Never prune/remove unrelated containers.
  // A timed-out Docker client might leave the container alive; forcibly remove just our probe.
  const target=containerId||name;
  await invoke(config,['container','rm','--force',target],15000).catch(()=>null);
  const listed=await invoke(config,['container','ls','-a','--no-trunc','--filter','name=^/'+name+'$','--format','{{.ID}}'],10000);
  containerRemoved=listed.exitCode===0&&listed.stdout.trim()==='';
  if(!containerRemoved)throw Error('Probe cleanup could not be verified; live use is prohibited');
 }
 if(!result)throw Error('Probe did not produce a result');
 return {...result,containerRemoved,policyChecked,containerId};
}
