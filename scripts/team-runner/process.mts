/** Starts one process with bounded output, time and environment. This is not isolation: see isolation.mts. */
import { spawn } from 'node:child_process';

export interface ProcessResult { exitCode: number | null; timedOut: boolean; stdout: string; stderr: string; durationMs: number }

const LIMIT = 20_000;
const env = () => ({
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
});

export function spawnBounded(program: string, args: string[], cwd: string, timeoutMs: number): Promise<ProcessResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '', stderr = '', timedOut = false, done = false;
    let grace: NodeJS.Timeout | undefined;
    const child = spawn(program, args, { cwd, env: env(), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', shell: false });
    child.stdout.on('data', (c) => { stdout = (stdout + c.toString()).slice(-LIMIT); });
    child.stderr.on('data', (c) => { stderr = (stderr + c.toString()).slice(-LIMIT); });
    // Reaches the process group only. A descendant that starts its own session escapes this.
    const killGroup = () => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch { /* The group is already gone. */ }
    };
    const complete = (exitCode: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(grace);
      resolve({ exitCode, timedOut, stdout, stderr, durationMs: Date.now() - started });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
      // An escaped descendant can keep the pipes open for ever; do not wait for it.
      grace = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); complete(null); }, 2000);
    }, timeoutMs);
    child.on('error', (e) => { stderr = `${stderr}\n${e.message}`.slice(-LIMIT); complete(null); });
    // Background children in the group must not outlive the command that started them.
    child.on('exit', killGroup);
    child.on('close', (code) => complete(code));
  });
}
