import { useEffect } from 'react';
import { isHosted, isTauri } from '@/platform/runtime';
import { useUiStore } from '@/stores/uiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/**
 * ⌘K (Ctrl+K elsewhere) opens search; ⌘1 / ⌘2 / ⌘3 switch workspace. Browsers keep ⌘1–9 for
 * their own tabs, so the web app does not offer those.
 */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault();
        useUiStore.getState().setSearchOpen(true);
        return;
      }
      if ((isHosted && !isTauri) || event.altKey || event.shiftKey) return;
      const { available, switchTo } = useWorkspaceStore.getState();
      const target = available[Number(event.key) - 1];
      if (!target) return;
      event.preventDefault();
      void switchTo(target.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
