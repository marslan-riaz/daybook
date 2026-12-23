import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isWorkspaceId, type WorkspaceId } from '@/domain/workspaces';
import { readPilotConfig } from '@/platform/cloudConfig';
import { run } from './repositories/supabase';

/** The hosted app's Supabase connection: sign-in client, what the account may open, and who has access. */

const TIMEOUT_MS = 25_000;

/** A request that hangs must fail, or a save or a space switch would wait forever. */
const fetchWithTimeout: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
};

export const connectSupabase = (url: string, key: string): SupabaseClient =>
  createClient(url, key, { auth: { detectSessionInUrl: false }, global: { fetch: fetchWithTimeout } });

/** Null when the public settings are missing or invalid; the app then stops with a setup error. */
export function configureCloud(url: string | undefined, key: string | undefined): SupabaseClient | null {
  const config = readPilotConfig(url, key);
  return config && connectSupabase(config.url, config.key);
}

export interface CloudAccess {
  isOwner: boolean;
  /** Spaces this account may open, with a counter that changes whenever their data does. */
  workspaces: { id: WorkspaceId; version: number }[];
}

export async function readAccess(client: SupabaseClient): Promise<CloudAccess> {
  const access: CloudAccess = await run(client.rpc('nudge_sync'));
  return { isOwner: access.isOwner === true, workspaces: access.workspaces.filter((w) => isWorkspaceId(w.id)) };
}

export interface CloudIdentity {
  userId: string;
  email: string;
  isOwner: boolean;
  workspaces: WorkspaceId[];
}

/** Owner only, enforced by the database. */
export async function listIdentities(client: SupabaseClient): Promise<CloudIdentity[]> {
  const rows: { user_id: string; email: string | null; is_owner: boolean; workspaces: string[] }[] = await run(client.rpc('nudge_access_list'));
  return rows.map((r) => ({ userId: r.user_id, email: r.email ?? r.user_id, isOwner: r.is_owner, workspaces: r.workspaces.filter(isWorkspaceId) }));
}

export async function setAccess(client: SupabaseClient, userId: string, workspace: WorkspaceId, granted: boolean): Promise<void> {
  await run(client.rpc('nudge_access_set', { p_user: userId, p_workspace: workspace, p_granted: granted }));
}
