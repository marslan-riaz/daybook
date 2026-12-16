import { FolderOpen } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { MAX_CLAUDE_TIMEOUT_MINUTES } from '@/domain/claudeRun';
import { desktopLauncher } from '@/platform/agentRun';
import { useSettingsStore } from '@/stores/settingsStore';
import { SettingRow, SettingsGroup } from './SettingRow';

/** Agents space: where "Run Claude once" may work, and for how long. */
export function ClaudeRunSettings() {
  const { billingRepoPath, claudeTimeoutMinutes, setBillingRepoPath, setClaudeTimeoutMinutes } = useSettingsStore();
  const [problem, setProblem] = useState<string | null>(null);

  const choose = async () => {
    setProblem(null);
    try {
      const folder = await desktopLauncher.pickFolder();
      if (!folder) return;
      // The folder is checked (a Git repo, not Nudge itself) before it is saved.
      await desktopLauncher.preflight(folder, folder);
      await setBillingRepoPath(folder);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <SettingsGroup
      id="settings-claude-run"
      title="Run Claude once"
      description="One manual Claude run on an Agents ticket, in a disposable copy of this repo. You confirm every run."
    >
      <SettingRow title="Billing repo" description={billingRepoPath || 'Not set. Runs are refused until it is.'}>
        <Button size="sm" disabled={!desktopLauncher.available} onClick={() => void choose()}>
          <FolderOpen size={13} aria-hidden="true" />
          {billingRepoPath ? 'Change…' : 'Choose…'}
        </Button>
      </SettingRow>
      {problem ? (
        <p role="alert" className="m-0 px-1 text-[13px] text-urg">
          {problem}
        </p>
      ) : null}
      <SettingRow title="Time limit" description={`Minutes before a run is stopped (1 to ${MAX_CLAUDE_TIMEOUT_MINUTES}).`}>
        <Input
          type="number"
          aria-label="Claude run time limit, in minutes"
          className="w-[110px] font-mono tabular-nums"
          min={1}
          max={MAX_CLAUDE_TIMEOUT_MINUTES}
          value={claudeTimeoutMinutes}
          onChange={(e) => void setClaudeTimeoutMinutes(Math.floor(Number(e.target.value)))}
        />
      </SettingRow>
    </SettingsGroup>
  );
}
