import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@supabase/supabase-js';
import { emptyDraft } from '@/domain/tasks';
import type { TaskDraft } from '@/domain/types';
import { ACCOUNTS, PASSWORD, type AccountName, type Stack } from './stack.mjs';

export async function signIn(stack: Stack, who: AccountName): Promise<SupabaseClient> {
  const client = signedOut(stack);
  const { error } = await client.auth.signInWithPassword({ email: ACCOUNTS[who].email, password: PASSWORD });
  if (error) throw error;
  return client;
}

export const signedOut = (stack: Stack): SupabaseClient =>
  createClient(stack.url, stack.key, { auth: { persistSession: false, autoRefreshToken: false } });

export const draft = (patch: Partial<TaskDraft> = {}): TaskDraft => ({ ...emptyDraft('2026-12-23', 30), title: 'Synthetic task', ...patch });
