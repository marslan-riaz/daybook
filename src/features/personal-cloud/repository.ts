import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readPilotConfig } from './config';
import { mapTask, PilotConflict, validateDraft, type Draft, type PilotTask } from './model';

export function configurePilot(url: string | undefined, key: string | undefined) {
  const cfg = readPilotConfig(url, key);
  return cfg ? createClient(cfg.url, cfg.key, { auth: { detectSessionInUrl: false } }) : null;
}

export function pilotRepository(client: SupabaseClient) {
  return {
    async allowed() {
      const { data, error } = await client.rpc('nudge_pilot_access');
      if (error) throw error;
      return data === true;
    },

    async list(): Promise<PilotTask[]> {
      const { data, error } = await client.from('nudge_pilot_tasks')
        .select('id,title,note,due_on,completed_at,revision').order('created_at', { ascending: false });
      if (error) throw error;
      return data.map(mapTask);
    },

    async create(id: string, draft: Draft) {
      const input = validateDraft(draft);
      const { data, error } = await client.rpc('nudge_pilot_create', {
        p_id: id,
        p_title: input.title,
        p_note: input.note,
        p_due_on: input.dueOn,
      }).single();
      if (error) throw error;
      return mapTask(data as Parameters<typeof mapTask>[0]);
    },

    async update(base: PilotTask, draft: Draft, complete: boolean) {
      const input = validateDraft(draft);
      const { data, error } = await client.rpc('nudge_pilot_update', {
        p_id: base.id,
        p_expected_revision: base.revision,
        p_title: input.title,
        p_note: input.note,
        p_due_on: input.dueOn,
        p_completed: complete,
      }).maybeSingle();
      if (error) throw error;
      if (!data) throw new PilotConflict('This task changed on another device. Review the latest version before saving again.');
      return mapTask(data as Parameters<typeof mapTask>[0]);
    },
  };
}

export type PilotRepository = ReturnType<typeof pilotRepository>;
