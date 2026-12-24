// Synthetic-only bridge from the approved runner queue to the Docker VM. No live backend registration.
// Only a small, single .mjs fixture file is copied into a fresh container; not a general project snapshot.
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { contains, type IsolationBackend } from '../isolation.mts';
import { runSyntheticNode, type DockerProbeConfig } from './docker-probe.mts';
const NODE='/usr/local/bin/node';
export function dockerFixtureBackend(config:DockerProbeConfig):IsolationBackend {
 return {
  id:'synthetic-docker-node24',
  kind:'synthetic-docker',
  async probe(policy){
   const result=await runSyntheticNode(config,`
    (async()=>{const fs=require('node:fs'),os=require('node:os'),net=require('node:net');
    const denied=process.argv.slice(1).every(p=>{try{fs.statSync(p);return false}catch{return true}});
    const s=net.connect({host:'192.0.2.1',port:443});
    const attempt=await new Promise(resolve=>{s.once('connect',()=>{s.destroy();resolve(false)});s.once('error',()=>resolve(true));s.setTimeout(800,()=>{s.destroy();resolve(true)});});
    const noWrite=p=>{try{fs.writeFileSync(p,'probe');return false}catch{return true}};
    fs.symlinkSync('/etc','/work/escape');
    console.log(JSON.stringify({networkDenied:attempt&&Object.values(os.networkInterfaces()).flat().every(i=>i.internal),deniedPathsUnreachable:denied,outsideWritesDenied:noWrite('/tmp/nudge-probe')&&noWrite('/etc/nudge-probe')&&noWrite('/work/escape/nudge-probe')}));})().catch(e=>{console.error(e);process.exitCode=1});
   `,policy.denied);
   if(result.exitCode!==0||!result.policyChecked)throw Error('Docker probe did not confirm boundary: '+result.stderr.slice(-300));
   return {...JSON.parse(result.stdout.trim()),descendantsTerminated:result.containerRemoved};
  },
  async run(policy,command){
   if(command.program!==NODE||command.args.length!==1||!/^[-A-Za-z0-9_]+\.mjs$/.test(command.args[0]))throw Error('Only a single synthetic Node fixture command is allowed');
   const file=path.join(policy.checkout,command.args[0]),info=await lstat(file);
   if(!info.isFile()||info.isSymbolicLink()||info.size>2048||!contains(await realpath(policy.checkout),await realpath(file)))throw Error('Invalid fixture source');
   const source=(await readFile(file)).toString('base64');
   if(source.length>4096)throw Error('Synthetic fixture source is too large');
   // Only these synthetic bytes, not the repository, Git metadata, environment or credentials, enter the VM.
   return runSyntheticNode(config,`
    const fs=require('node:fs'),{spawnSync}=require('node:child_process');
    const [name,b64]=process.argv.slice(1);
    fs.writeFileSync('/work/'+name,Buffer.from(b64,'base64'));
    const result=spawnSync('/usr/local/bin/node',[name],{cwd:'/work',stdio:'inherit',shell:false});
    if(result.error){console.error(result.error.message);process.exitCode=1;}else process.exitCode=result.status??1;
   `,[command.args[0],source],command.timeoutMs);
  }
 };
}
