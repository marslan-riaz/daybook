import type { SupabaseClient } from '@supabase/supabase-js';
import { run } from './repositories/supabase';
export type RunnerStatus = 'queued' | 'running' | 'verified' | 'failed' | 'blocked' | 'cancelled';
export interface RunnerGrant { userId: string; workspace: string; email: string }
/** `lease_expired` is decided by the server's clock. */
export interface RunnerJob { request_id: string; task_id: string; project: string; revision: string; profile: string; status: RunnerStatus; approved_at: string; lease_until: string | null; lease_expired: boolean }
export interface RunnerApproval { requestId: string; taskId: string; runnerId: string; project: string; revision: string; profile: string }
export function runnerOwnerApi(client: SupabaseClient) {
  return {
    list: async (): Promise<RunnerGrant[]> => await run(client.rpc('nudge_runner_list')),
    /** One task's requests: every active one, then the latest finished ones. */
    jobs: async (taskId: string): Promise<RunnerJob[]> => await run(client.rpc('nudge_runner_jobs', {p_task:taskId})),
    grant: async (userId: string, enabled: boolean) => { await run(client.rpc('nudge_runner_grant', {p_user:userId,p_workspace:'agents',p_enabled:enabled})); },
    /** Returns the request's status now; repeating an approval may find it already finished or cancelled. */
    approve: async (a: RunnerApproval): Promise<RunnerStatus> => (await run(client.rpc('nudge_runner_approve',{p_request:a.requestId,p_task:a.taskId,p_runner:a.runnerId,p_project:a.project,p_revision:a.revision,p_profile:a.profile}))).status,
    cancel: async (id: string): Promise<RunnerStatus> => (await run(client.rpc('nudge_runner_cancel',{p_request:id}))).status,
  };
}
export type RunnerOwnerApi = ReturnType<typeof runnerOwnerApi>;
