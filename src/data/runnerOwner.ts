import type { SupabaseClient } from '@supabase/supabase-js';
import { run } from './repositories/supabase';
export interface RunnerGrant { userId: string; workspace: string; email: string }
export interface RunnerJob { request_id: string; task_id: string; project: string; revision: string; profile: string; status: string; approved_at: string; lease_until: string | null }
export interface RunnerApproval { requestId: string; taskId: string; runnerId: string; project: string; revision: string; profile: string }
export function runnerOwnerApi(client: SupabaseClient) {
  return {
    list: async (): Promise<RunnerGrant[]> => await run(client.rpc('nudge_runner_list')),
    jobs: async (): Promise<RunnerJob[]> => await run(client.rpc('nudge_runner_jobs')),
    grant: async (userId: string, enabled: boolean) => { await run(client.rpc('nudge_runner_grant', {p_user:userId,p_workspace:'agents',p_enabled:enabled})); },
    approve: async (a: RunnerApproval) => await run(client.rpc('nudge_runner_approve',{p_request:a.requestId,p_task:a.taskId,p_runner:a.runnerId,p_project:a.project,p_revision:a.revision,p_profile:a.profile})),
    cancel: async (id: string) => { await run(client.rpc('nudge_runner_cancel',{p_request:id})); },
  };
}
export type RunnerOwnerApi = ReturnType<typeof runnerOwnerApi>;
