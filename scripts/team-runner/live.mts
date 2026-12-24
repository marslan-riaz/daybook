/**
 * What a live run will have to pass, in order: a valid configuration, a verified isolation backend,
 * and only then the credential. Nothing calls this yet; worker-cli.mts stops before it.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { requireBackend, type IsolationBackend } from './isolation.mts';
import { isId, roots, validProfile, type Config } from './runner.mts';

export interface LiveConfig extends Config {
  endpoint: string;
  expectedProjectRef: string;
  publishableKey: string;
  runnerEmail: string;
  keychainService: 'NudgeTeamRunner';
  allowLive: true;
}
const KEYS = ['allowLive', 'endpoint', 'expectedProjectRef', 'git', 'keychainService', 'projects', 'publishableKey', 'runRoot', 'runnerEmail', 'workRoot'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPath = (v: unknown): v is string => typeof v === 'string' && path.isAbsolute(v);

function isExactOrigin(value: unknown, ref: string): boolean {
  if (typeof value !== 'string') return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  // Comparing with the parsed origin rules out paths, ports, user info, queries and odd spellings.
  return url.protocol === 'https:' && url.hostname === `${ref}.supabase.co` && url.port === '' && value === url.origin;
}

/** Throws with the name of the setting that is wrong, never its value. */
export function parseLiveConfig(value: unknown): LiveConfig {
  const wrong = (setting: string): never => { throw new Error(`Live configuration refused: ${setting}.`); };
  if (!isObject(value)) return wrong('not an object');
  if (Object.keys(value).sort().join() !== KEYS.join()) return wrong('missing or unknown settings');
  if (value.allowLive !== true) return wrong('allowLive must be true');
  const ref = value.expectedProjectRef;
  if (typeof ref !== 'string' || !/^[a-z0-9]{20}$/.test(ref)) return wrong('expectedProjectRef');
  if (!isExactOrigin(value.endpoint, ref)) return wrong('endpoint');
  if (typeof value.publishableKey !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]{8,200}$/.test(value.publishableKey)) return wrong('publishableKey must be a publishable key');
  if (typeof value.runnerEmail !== 'string' || value.runnerEmail.length > 254 || !/^[A-Za-z0-9][^\s@]*@[^\s@]+\.[^\s@]+$/.test(value.runnerEmail)) return wrong('runnerEmail');
  if (value.keychainService !== 'NudgeTeamRunner') return wrong('keychainService');
  for (const setting of ['git', 'runRoot', 'workRoot']) if (!isPath(value[setting])) return wrong(setting);
  if (!isObject(value.projects) || !Object.keys(value.projects).length) return wrong('projects');
  for (const [id, project] of Object.entries(value.projects)) {
    if (!isId(id) || !isObject(project) || !isPath(project.repo) || !isObject(project.profiles)) return wrong('projects');
    const profiles = Object.entries(project.profiles);
    if (!profiles.length || !profiles.every(([name, profile]) => isId(name) && validProfile(profile))) return wrong('projects');
  }
  return value as unknown as LiveConfig;
}

/** macOS Keychain. The password is never in the config, a ticket, process arguments, evidence or logs. */
export function readKeychain(config: LiveConfig): string {
  if (process.platform !== 'darwin') throw new Error('The pilot live credential adapter currently supports macOS Keychain only.');
  return execFileSync('/usr/bin/security', ['find-generic-password', '-s', config.keychainService, '-a', config.runnerEmail, '-w'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, '');
}

export async function openLiveSession(value: unknown, isolation: IsolationBackend | undefined, readPassword: (config: LiveConfig) => string = readKeychain): Promise<{ client: SupabaseClient; config: LiveConfig }> {
  const config = parseLiveConfig(value);
  if (isolation?.kind !== 'os-enforced') throw new Error('Live runs need a verified isolation backend.');
  // Checks the list of verified backends before looking at any folder.
  await requireBackend(isolation, [config.runRoot, config.workRoot]);
  await roots(config);
  const client = createClient(config.endpoint, config.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { error } = await client.auth.signInWithPassword({ email: config.runnerEmail, password: readPassword(config) });
  if (error) throw new Error('Runner authentication failed; check separate account and Keychain entry.');
  return { client, config };
}
