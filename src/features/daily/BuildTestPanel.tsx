import { FlaskRound, Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { getRepositories } from '@/data';
import { accountRoute, accountsProblem, type AccountRoute, type AccountStatus } from '@/domain/buildTest';
import type { ClaudePreflight } from '@/domain/claudeRun';
import { formatDayTime } from '@/domain/time';
import type { AgentRun, Task } from '@/domain/types';
import { cn } from '@/lib/utils';
import { desktopLauncher } from '@/platform/agentRun';
import { claudeBuilder, codexTester, desktopAccounts } from '@/platform/buildTest';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskStore } from '@/stores/taskStore';

const STATUS: Record<AgentRun['status'], { label: string; tone: string }> = {
  running: { label: 'Running', tone: 'bg-med-bg text-med' },
  ready_for_review: { label: 'Verified', tone: 'bg-ok-bg text-ok' },
  needs_input: { label: 'Failed or blocked', tone: 'bg-warn-bg text-warn' },
  interrupted: { label: 'Interrupted', tone: 'bg-low-bg text-low' },
};

const ROUTE: Record<AccountRoute, { label: string; tone: string }> = {
  subscription: { label: 'Signed-in account', tone: 'bg-ok-bg text-ok' },
  unknown: { label: 'Check the output', tone: 'bg-warn-bg text-warn' },
  'api-key': { label: 'API key: refused', tone: 'bg-urg-bg text-urg' },
  'not-signed-in': { label: 'Not signed in', tone: 'bg-urg-bg text-urg' },
  missing: { label: 'Not installed', tone: 'bg-urg-bg text-urg' },
};

/**
 * Build and test: Claude builds the ticket in one disposable checkout, Codex builds and tests
 * exactly that change in another, and Nudge posts Verified, Failed or Blocked on this ticket.
 */
export function BuildTestPanel({ task }: { task: Task }) {
  const version = useTaskStore((s) => s.version);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getRepositories()
      .then((repos) => repos.runs.listForTask(task.id))
      .then((list) => !cancelled && setRuns(list.filter((r) => r.kind === 'build_and_test')))
      .catch((error) => console.error('Could not load runs', error));
    return () => {
      cancelled = true;
    };
  }, [task.id, version]);

  const running = runs.some((r) => r.status === 'running');

  return (
    <section aria-labelledby={`build-test-${task.id}`} className="flex flex-col gap-2.5 rounded-[8px] border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <FlaskRound size={13} className="text-muted" aria-hidden="true" />
        <span id={`build-test-${task.id}`} className="text-[13px] font-semibold">
          Build and test
        </span>
        <span className="text-[12px] text-muted">
          {claudeBuilder.label} builds, {codexTester.label} tests. Real run, you confirm first.
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={running || task.status !== 'pending' || !desktopLauncher.available} onClick={() => setConfirming(true)}>
          {running ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <FlaskRound size={13} aria-hidden="true" />}
          {running ? 'Building and testing…' : 'Build and test…'}
        </Button>
        {!desktopLauncher.available ? <span className="text-[12.5px] text-muted">Desktop app only.</span> : null}
      </div>
      {runs.length > 0 ? (
        <ol aria-label="Build and test runs" className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
          {runs.slice(0, 5).map((run) => (
            <li key={run.id} className="flex items-center gap-2">
              <span className="text-muted">Build and test</span>
              <time dateTime={run.startedAt} className="font-mono text-[11.5px] text-muted tabular-nums">
                {formatDayTime(new Date(run.startedAt))}
              </time>
              <span className={cn('ml-auto rounded-[5px] px-1.5 py-px font-medium', STATUS[run.status].tone)}>{STATUS[run.status].label}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {confirming ? <ConfirmBuildTest task={task} onClose={() => setConfirming(false)} /> : null}
    </section>
  );
}

function ConfirmBuildTest({ task, onClose }: { task: Task; onClose: () => void }) {
  const configured = useSettingsStore((s) => s.billingRepoPath);
  const timeoutMinutes = useSettingsStore((s) => s.claudeTimeoutMinutes);
  const checkClaudeRun = useTaskStore((s) => s.checkClaudeRun);
  const runBuildAndTest = useTaskStore((s) => s.runBuildAndTest);
  const [selected, setSelected] = useState(configured);
  const [preflight, setPreflight] = useState<ClaudePreflight | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [accounts, setAccounts] = useState<AccountStatus[] | null>(null);
  const [checkingAccounts, setCheckingAccounts] = useState(false);
  const [accountsChecked, setAccountsChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    setPreflight(null);
    setProblem(null);
    void checkClaudeRun(task.id, selected).then((check) => {
      if (cancelled) return;
      if (check.ok) setPreflight(check.preflight);
      else setProblem(check.reason);
      setChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, [task.id, selected, checkClaudeRun]);

  const checkAccounts = async () => {
    setCheckingAccounts(true);
    setAccountsChecked(false);
    try {
      setAccounts(await desktopAccounts.check());
    } catch (error) {
      setAccounts([]);
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setCheckingAccounts(false);
    }
  };

  const accountProblem = accounts ? accountsProblem(accounts, [claudeBuilder.id, codexTester.id]) : 'Check both accounts first.';
  const ready = !checking && preflight !== null && accounts !== null && accountProblem === null && accountsChecked;

  const start = () => {
    if (!preflight || !accounts) return;
    onClose();
    void runBuildAndTest({ taskId: task.id, selected, preflight, accounts });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Build and test" description="Check what will run. Nothing starts until you press Start." className="w-[min(680px,94vw)]">
        <dl className="m-0 grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13.5px]">
          <dt className="text-muted">Ticket</dt>
          <dd className="m-0 [overflow-wrap:anywhere]">
            <span className="font-medium">{task.title}</span>
            <span className="block font-mono text-[11.5px] text-muted">{task.id}</span>
          </dd>
          <dt className="text-muted">Billing repo</dt>
          <dd className="m-0 font-mono text-[12.5px] [overflow-wrap:anywhere]">{configured || 'Not set (Settings, Run Claude once)'}</dd>
          <dt className="text-muted">Selected folder</dt>
          <dd className="m-0 flex flex-col items-start gap-1.5">
            <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{selected || 'None'}</span>
            <Button size="sm" variant="ghost" onClick={() => void desktopLauncher.pickFolder().then((f) => f && setSelected(f))}>
              Choose another folder…
            </Button>
          </dd>
          <dt className="text-muted">Base revision</dt>
          <dd className="m-0">
            {checking ? (
              <span className="text-muted">Checking…</span>
            ) : preflight ? (
              <>
                <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{preflight.baseRevision}</span>
                <span className="block text-[12.5px] text-muted">
                  {preflight.branch ? `${preflight.branch}: ` : 'Detached: '}
                  {preflight.subject}
                </span>
              </>
            ) : (
              <span className="text-muted">Not available</span>
            )}
          </dd>
        </dl>

        <section aria-label="Accounts" className="flex flex-col gap-2 rounded-[8px] bg-raised p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold">Accounts and billing routes</span>
            <Button size="sm" onClick={() => void checkAccounts()} disabled={checkingAccounts}>
              {checkingAccounts ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />}
              {accounts ? 'Check again' : 'Check accounts'}
            </Button>
          </div>
          {accounts?.map((a) => {
            const route = ROUTE[accountRoute(a)];
            return (
              <div key={a.tool} className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-[13px]">
                  <span className="font-medium capitalize">{a.tool}</span>
                  <span className="font-mono text-[11.5px] text-muted [overflow-wrap:anywhere]">{a.path ?? ''}</span>
                  <span className={cn('ml-auto rounded-[5px] px-1.5 py-px text-[11.5px] font-medium', route.tone)}>{route.label}</span>
                </div>
                <pre className="m-0 max-h-24 overflow-auto rounded-[6px] bg-panel px-2 py-1.5 font-mono text-[11.5px] whitespace-pre-wrap text-muted">{a.output || '(no output)'}</pre>
              </div>
            );
          })}
          {accounts && accountProblem === null ? (
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" checked={accountsChecked} onChange={(e) => setAccountsChecked(e.target.checked)} className="mt-0.5 accent-accent" />
              I checked both accounts and their billing routes and usage limits.
            </label>
          ) : null}
        </section>

        {preflight?.hasUncommittedChanges ? (
          <p className="m-0 flex items-start gap-2 rounded-[7px] bg-warn-bg px-3 py-2 text-[13px] text-warn">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            The billing repo has uncommitted changes. They are not part of the run: both agents start from the revision above.
          </p>
        ) : null}
        {problem || (accounts && accountProblem) ? (
          <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
            Cannot start: {problem ?? accountProblem}
          </p>
        ) : null}

        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[12.5px] text-muted">
          <li>{claudeBuilder.label} builds once in a disposable checkout at the revision above. Its exact changes, new files included, are saved before that checkout is removed.</li>
          <li>{codexTester.label} builds and tests exactly that change in a fresh checkout and may not edit it. Nudge checks the checkout held the change, not the base.</li>
          <li>Each agent can only read and write its own checkout (macOS sandbox); your main checkout is off limits. API keys are never passed on.</li>
          <li>Verified, Failed or Blocked is posted on this ticket with the test evidence. No retries, commits, pushes, merges or ticket changes. Each phase stops after {timeoutMinutes} min.</li>
        </ul>

        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button>Cancel</Button>
          </DialogClose>
          <Button variant="primary" disabled={!ready} onClick={start}>
            <FlaskRound size={13} aria-hidden="true" />
            Start build and test
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
