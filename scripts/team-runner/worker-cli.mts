// Local one-shot worker. Live mode is opt-in. Use a separately provisioned Agents-only identity.
// This command has not been authorized for any real Supabase environment by default.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { runNextApproved, runApprovedOnce } from './worker.mts';
import type { Config } from './runner.mts';
interface LocalConfig extends Config {
  endpoint: string;
  publishableKey: string;
  expectedProjectRef: string;
  runnerEmail: string;
  keychainService: string;
  allowLive?: boolean;
}
try {
  const [, , configFile, flag, requestId] = process.argv;
  if(!configFile||flag!=='--live-once')throw new Error('Usage: node worker-cli.mts <local-config.json> --live-once [approved-request-uuid]. Live requires explicit local opt-in.');
  // Source review HOLD: do not permit real activation before verified process isolation.
  throw new Error('Live activation is disabled pending verified runner isolation and authorization hardening.');
  const config=JSON.parse(await readFile(configFile,'utf8')) as LocalConfig;
  if(!config.allowLive||!config.expectedProjectRef||config.endpoint!=='https://'+config.expectedProjectRef+'.supabase.co'||!/^sb_publishable_[\w-]+$/.test(config.publishableKey)||!config.runnerEmail||config.keychainService!=='NudgeTeamRunner')throw new Error('Live endpoint or protected runner configuration is missing; refusing to run.');
  if(process.platform!=='darwin')throw new Error('The pilot live credential adapter currently supports macOS Keychain only.');
  // No secret is present in the config, ticket, process args, evidence or logs.
  let password=execFileSync('/usr/bin/security',['find-generic-password','-s',config.keychainService,'-a',config.runnerEmail,'-w'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).replace(/\r?\n$/,'');
  const client=createClient(config.endpoint,config.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {error}=await client.auth.signInWithPassword({email:config.runnerEmail,password});password='';
  if(error)throw new Error('Runner authentication failed; check separate account and Keychain entry.');
  const result=requestId?await runApprovedOnce(client,requestId,config):await runNextApproved(client,config);
  console.log(JSON.stringify(result));if(result.status==='blocked'||result.status==='failed')process.exitCode=2;
}catch(e){console.error(e instanceof Error?e.message:'Runner stopped.');process.exitCode=2;}
