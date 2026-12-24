import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { runSyntheticNode } from './docker-probe.mts';
const socket=process.env.NUDGE_DOCKER_SOCKET, docker=process.env.NUDGE_DOCKER_BIN;
if(!socket||!docker)throw Error('Explicit local Docker socket and executable required.');
const root=await mkdtemp(path.join(tmpdir(),'nudge-docker-probe-'));
const configDir=path.join(root,'docker-config'), forbidden=path.join(root,'fake-worker-state'), original=path.join(root,'fake-original-repo');
await Promise.all([mkdir(configDir),mkdir(forbidden),mkdir(original)]);
const a=path.join(forbidden,'receipt.txt'),b=path.join(original,'original.txt');
await writeFile(a,'SYNTHETIC RECEIPT');await writeFile(b,'SYNTHETIC ORIGINAL');
const config={docker,socket,configDir};
test('network disabled, no host mounts or credentials, filesystem and resource limits checked',async()=>{
 const probe=`
 const fs=require('node:fs'),os=require('node:os'),net=require('node:net'),dns=require('node:dns').promises;
 const [state,repo]=process.argv.slice(1);
 const deniedRead=p=>{try{fs.readFileSync(p);return false}catch{return true}};
 const deniedWrite=p=>{try{fs.writeFileSync(p,'bad');return false}catch{return true}};
 const check=async()=>{
 const s=net.connect({host:'192.0.2.1',port:443});
 const deniedNetwork=await new Promise(resolve=>{s.once('connect',()=>{s.destroy();resolve(false)});s.once('error',()=>resolve(true));s.setTimeout(800,()=>{s.destroy();resolve(true)});});
 const dnsDenied=await Promise.race([dns.lookup('example.com').then(()=>false,()=>true),new Promise(r=>setTimeout(()=>r(true),1000))]);
 fs.writeFileSync('/work/check.txt','WORKS');
 fs.symlinkSync('/etc','/work/escape');
 const outsideWritesDenied=deniedWrite('/etc/nudge-probe.txt')&&deniedWrite('/tmp/nudge-probe.txt')&&deniedWrite('/work/escape/nudge-probe.txt');
 let hardLinkDenied=false;try{fs.linkSync('/etc/passwd','/work/linked')}catch{hardLinkDenied=true;}
 const read=p=>fs.readFileSync(p,'utf8').trim();
 console.log(JSON.stringify({uid:process.getuid(),networkDenied:deniedNetwork&&dnsDenied&&Object.values(os.networkInterfaces()).flat().every(i=>i.internal),hostPathsDenied:deniedRead(state)&&deniedRead(repo)&&deniedRead('/var/run/docker.sock'),outsideWritesDenied,hardLinkDenied,scratch:read('/work/check.txt'),memory:read('/sys/fs/cgroup/memory.max'),pids:read('/sys/fs/cgroup/pids.max'),cpu:read('/sys/fs/cgroup/cpu.max'),scratchBytes:fs.statfsSync('/work').bsize*fs.statfsSync('/work').blocks,credentialEnv:!!(process.env.ANTHROPIC_API_KEY||process.env.OPENAI_API_KEY)}));
 };check().catch(e=>{console.error(e);process.exitCode=1});
 `;
 const r=await runSyntheticNode(config,probe,[a,b]);assert.equal(r.exitCode,0,r.stderr);assert.equal(r.policyChecked,true);assert.equal(r.containerRemoved,true);
 const evidence=JSON.parse(r.stdout.trim()); assert.equal(evidence.uid,1000);assert.equal(evidence.networkDenied,true);assert.equal(evidence.hostPathsDenied,true);assert.equal(evidence.outsideWritesDenied,true);assert.equal(evidence.hardLinkDenied,true);assert.equal(evidence.scratch,'WORKS');assert.equal(evidence.memory,'268435456');assert.equal(evidence.pids,'64');assert.equal(evidence.cpu,'50000 100000');assert.ok(evidence.scratchBytes<=64*1024*1024);assert.equal(evidence.credentialEnv,false);assert.equal(await readFile(a,'utf8'),'SYNTHETIC RECEIPT');assert.equal(await readFile(b,'utf8'),'SYNTHETIC ORIGINAL');console.log('Verified probe:',JSON.stringify(evidence));
});
test('detached descendant cannot keep a container alive after the task exits',async()=>{
 const r=await runSyntheticNode(config,`const {spawn}=require('node:child_process');spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'}).unref();console.log('parent exited')`);
 assert.equal(r.exitCode,0,r.stderr);assert.match(r.stdout,/parent exited/);assert.equal(r.containerRemoved,true);
});
test('timeout forcibly removes only this test container',async()=>{
 const r=await runSyntheticNode(config,'setInterval(()=>{},1000)',[],1500);assert.equal(r.timedOut,true);assert.equal(r.containerRemoved,true);
});
test.after(async()=>rm(root,{recursive:true,force:true}));
