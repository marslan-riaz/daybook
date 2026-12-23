import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { CloudIdentity } from '@/data/hosted';
import { WORKSPACES, type WorkspaceId } from '@/domain/workspaces';
import { useAccountStore } from '@/stores/accountStore';
import { SettingRow, SettingsGroup } from './SettingRow';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Hosted app, owner only: which spaces each account can open. Applies at once; the database enforces it. */
export function AccessSettings() {
  const account = useAccountStore((s) => s.account);
  const [people, setPeople] = useState<CloudIdentity[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isOwner = account?.isOwner === true;

  useEffect(() => {
    if (!account || !isOwner) return;
    let cancelled = false;
    account
      .listIdentities()
      .then((list) => !cancelled && setPeople(list))
      .catch((e) => !cancelled && setError(message(e)));
    return () => {
      cancelled = true;
    };
  }, [account, isOwner]);

  if (!account || !isOwner) return null;

  const change = async (person: CloudIdentity, workspace: WorkspaceId, granted: boolean) => {
    setBusy(`${person.userId}/${workspace}`);
    setError(null);
    try {
      await account.setAccess(person.userId, workspace, granted);
      setPeople(await account.listIdentities());
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsGroup
      id="settings-access"
      title="People and access"
      description="Choose the spaces each account can open and change. Taking a space away applies at once. New accounts are created in the Supabase dashboard and start with no spaces."
      after={
        error ? (
          <p role="alert" className="m-0 rounded-[8px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
            {error}
          </p>
        ) : undefined
      }
    >
      {people === null && !error ? <SettingRow description="Loading…" /> : null}
      {people?.map((person) => (
        <SettingRow
          key={person.userId}
          title={<span className="[overflow-wrap:anywhere]">{person.email}</span>}
          description={person.isOwner ? 'Owner. Always has every space.' : person.workspaces.length === 0 ? 'No spaces.' : undefined}
        >
          {person.isOwner ? null : (
            <div role="group" aria-label={`Spaces for ${person.email}`} className="flex flex-wrap gap-1">
              {WORKSPACES.map(({ id, label }) => {
                const on = person.workspaces.includes(id);
                return (
                  <Button
                    key={id}
                    size="sm"
                    aria-pressed={on}
                    variant={on ? 'selected' : 'default'}
                    disabled={busy !== null}
                    onClick={() => void change(person, id, !on)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
          )}
        </SettingRow>
      ))}
    </SettingsGroup>
  );
}
