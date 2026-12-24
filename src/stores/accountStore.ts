import { create } from 'zustand';
import type { CloudIdentity } from '@/data/hosted';
import type { RunnerOwnerApi } from '@/data/runnerOwner';
import type { WorkspaceId } from '@/domain/workspaces';

/** The signed-in account of the hosted web app. Always null in the Mac app, which has no accounts. */
export interface Account {
  email: string;
  /** Only decides what is shown; the database checks every owner action itself. */
  isOwner: boolean;
  signOut: () => void;
  runnerOwner?: RunnerOwnerApi;
  listIdentities: () => Promise<CloudIdentity[]>;
  setAccess: (userId: string, workspace: WorkspaceId, granted: boolean) => Promise<void>;
}

export const useAccountStore = create<{ account: Account | null }>(() => ({ account: null }));
