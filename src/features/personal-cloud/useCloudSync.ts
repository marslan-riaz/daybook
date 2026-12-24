import type { SupabaseClient } from '@supabase/supabase-js';
import { useEffect } from 'react';
import { readAccess } from '@/data/hosted';
import { clearCloudNotifications, onCloudCheck } from '@/platform/background';
import { useAccountStore } from '@/stores/accountStore';
import { useLeaveStore } from '@/stores/leaveStore';
import { useReminderStore } from '@/stores/reminderStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskStore } from '@/stores/taskStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const EVERY_MS = 15_000;

/** A failure here must not keep a lost space open. */
const clearNotifications = (pause: boolean) =>
  clearCloudNotifications({ pause }).catch((error) => console.error('Could not clear notifications', error));

/** Reloads the open space from the server. False when part of it did not arrive. */
async function reload(): Promise<boolean> {
  const first = await Promise.all([useSettingsStore.getState().load(), useLeaveStore.getState().load()]);
  const second = await Promise.all([useTaskStore.getState().refresh(), useReminderStore.getState().load()]);
  useTaskStore.setState((s) => ({ version: s.version + 1 }));
  useReminderStore.setState((s) => ({ version: s.version + 1 }));
  return [...first, ...second].every(Boolean);
}

/**
 * Brings in changes made on other devices: asks for each space's change counter every 15
 * seconds while the page is visible, and when it is shown again or back online, and reloads only
 * when one moved. Also follows spaces the owner grants or takes away. On the Mac this goes on
 * while the window is hidden, because its reminders do too.
 */
export function useCloudSync(client: SupabaseClient) {
  useEffect(() => {
    let stopped = false;
    let busy = false;
    let again = false;
    let versions: string | null = null;

    const check = async (hidden = false) => {
      if (stopped || (!hidden && document.visibilityState !== 'visible') || useWorkspaceStore.getState().switching) return;
      if (busy) {
        // Its answer may be older than what this check was asked for: look once more after it.
        again = true;
        return;
      }
      busy = true;
      try {
        const access = await readAccess(client);
        if (stopped) return;
        const { account } = useAccountStore.getState();
        if (account && account.isOwner !== access.isOwner) useAccountStore.setState({ account: { ...account, isOwner: access.isOwner } });

        const ids = access.workspaces.map((w) => w.id);
        const { available, active, setAvailable } = useWorkspaceStore.getState();
        // Nothing left to show: start again, which ends on the "no spaces" screen.
        if (ids.length === 0) {
          await clearNotifications(true);
          return window.location.reload();
        }
        // The spaces that are left send their reminders again right after this.
        if (available.some((w) => !ids.includes(w.id))) await clearNotifications(false);
        if (!ids.includes(active) || ids.join() !== available.map((w) => w.id).join()) await setAvailable(ids);

        const latest = JSON.stringify(access.workspaces);
        // A reload cut short is tried again at the next check.
        if (versions === null || versions === latest || (await reload())) versions = latest;
      } catch (error) {
        // Offline or a dropped request: the next check tries again, and saving reports its own errors.
        console.error('Could not check for changes', error);
      } finally {
        busy = false;
        if (again) {
          again = false;
          void check(true);
        }
      }
    };

    // Also in a hidden window: a change since the first load would otherwise go unseen.
    void check(true);
    const now = () => void check();
    const timer = window.setInterval(now, EVERY_MS);
    window.addEventListener('focus', now);
    window.addEventListener('online', now);
    const stopListening = onCloudCheck(() => void check(true));
    document.addEventListener('visibilitychange', now);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', now);
      window.removeEventListener('online', now);
      stopListening();
      document.removeEventListener('visibilitychange', now);
    };
  }, [client]);
}
