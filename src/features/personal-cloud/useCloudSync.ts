import type { SupabaseClient } from '@supabase/supabase-js';
import { useEffect } from 'react';
import { readAccess } from '@/data/hosted';
import { useAccountStore } from '@/stores/accountStore';
import { useLeaveStore } from '@/stores/leaveStore';
import { useReminderStore } from '@/stores/reminderStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskStore } from '@/stores/taskStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const EVERY_MS = 15_000;

/** Reloads the open space from the server. */
async function reload() {
  await Promise.all([useSettingsStore.getState().load(), useLeaveStore.getState().load()]);
  await Promise.all([useTaskStore.getState().refresh(), useReminderStore.getState().load()]);
  useTaskStore.setState((s) => ({ version: s.version + 1 }));
  useReminderStore.setState((s) => ({ version: s.version + 1 }));
}

/**
 * Brings in changes made on other devices: asks for each space's change counter every 15
 * seconds while the page is visible, and when it is shown again, and reloads only when one
 * moved. Also follows spaces the owner grants or takes away.
 */
export function useCloudSync(client: SupabaseClient) {
  useEffect(() => {
    let stopped = false;
    let busy = false;
    let versions: string | null = null;

    const check = async () => {
      if (stopped || busy || document.visibilityState !== 'visible' || useWorkspaceStore.getState().switching) return;
      busy = true;
      try {
        const access = await readAccess(client);
        if (stopped) return;
        const { account } = useAccountStore.getState();
        if (account && account.isOwner !== access.isOwner) useAccountStore.setState({ account: { ...account, isOwner: access.isOwner } });

        const ids = access.workspaces.map((w) => w.id);
        const { available, active, setAvailable } = useWorkspaceStore.getState();
        // Nothing left to show: start again, which ends on the "no spaces" screen.
        if (ids.length === 0) return window.location.reload();
        if (!ids.includes(active) || ids.join() !== available.map((w) => w.id).join()) await setAvailable(ids);

        const latest = JSON.stringify(access.workspaces);
        if (versions !== null && versions !== latest) await reload();
        versions = latest;
      } catch (error) {
        // Offline or a dropped request: the next check tries again, and saving reports its own errors.
        console.error('Could not check for changes', error);
      } finally {
        busy = false;
      }
    };

    void check();
    const now = () => void check();
    const timer = window.setInterval(now, EVERY_MS);
    window.addEventListener('focus', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, [client]);
}
