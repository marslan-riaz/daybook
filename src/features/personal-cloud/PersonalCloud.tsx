import { LogOut } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { PageError, Sheet } from '@/components/ui/page';
import { HostedDailyPage } from './HostedDailyPage';
import { HostedShell } from './HostedShell';
import { configurePilot, pilotRepository, type PilotRepository } from './repository';

const client = configurePilot(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
const repository = client ? pilotRepository(client) : null;

/** Light or dark from the device. The hosted preview keeps no local settings. */
function useSystemTheme() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => {
      document.documentElement.classList.toggle('dark', media.matches);
      document.documentElement.dataset.theme = media.matches ? 'dark' : 'light';
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
}

/** Sign-in and status screens: a narrow column, no sidebar until an account with access is open. */
function Narrow({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-bg text-text">
      <main className="px-4 pt-5 pb-8 sm:px-8 sm:pt-7">
        <div className="mx-auto flex w-full max-w-md flex-col gap-4 pt-[8vh]">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-signal" />
            Nudge
            <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-xs font-normal text-muted">Personal · Private workspace</span>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

function Status({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="m-0 text-muted">
      {children}
    </p>
  );
}

function Login({ supabase }: { supabase: SupabaseClient }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError('');
    try {
      const result = await supabase.auth.signInWithPassword({
        email: String(fields.get('email') ?? '').trim(),
        password: String(fields.get('password') ?? ''),
      });
      if (result.error) setError('Couldn’t sign in. Check the email and password for your invited account.');
    } catch {
      setError('Couldn’t reach Nudge. Check your connection and try again.');
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  return (
    <Sheet aria-labelledby="sign-in-head" className="p-6 sm:p-7">
      <form className="flex flex-col gap-4" onSubmit={signIn}>
        <div className="flex flex-col gap-1.5">
          <h1 id="sign-in-head" className="m-0 font-display text-[28px] leading-tight font-semibold tracking-[-0.02em]">
            Sign in to Personal
          </h1>
          <p className="m-0 text-muted">Use the account invited to this private workspace.</p>
        </div>
        <Field label="Email">
          <Input name="email" type="email" autoComplete="username" required className="h-11" />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" required className="h-11" />
        </Field>
        {error ? (
          <p role="alert" className="m-0 rounded-[7px] bg-urg-bg px-3 py-2 text-[13px] text-urg">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" className="h-11 self-start px-5" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </Sheet>
  );
}

/** Tasks only for an allowlisted account; the database enforces the same rule on every read and write. */
function AccessGate({ repo, signOut }: { repo: PilotRepository; signOut: () => void }) {
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied' | 'error'>('checking');
  useEffect(() => {
    let current = true;
    void repo
      .allowed()
      .then((allowed) => {
        if (current) setAccess(allowed ? 'allowed' : 'denied');
      })
      .catch(() => {
        if (current) setAccess('error');
      });
    return () => {
      current = false;
    };
  }, [repo]);

  if (access === 'allowed') {
    return (
      <HostedShell signOut={signOut}>
        <HostedDailyPage repo={repo} />
      </HostedShell>
    );
  }
  return (
    <Narrow>
      {access === 'checking' ? <Status>Checking account access…</Status> : null}
      {access === 'denied' ? <PageError>This account isn’t invited to the preview.</PageError> : null}
      {access === 'error' ? <PageError>Couldn’t check your access. Refresh or sign out and try again.</PageError> : null}
      {access !== 'checking' ? (
        <div>
          <Button variant="ghost" onClick={signOut}>
            <LogOut size={15} aria-hidden="true" />
            Sign out
          </Button>
        </div>
      ) : null}
    </Narrow>
  );
}

/**
 * The hosted Personal preview: Supabase sign-in, then Personal's Daily Tasks from the cloud.
 * Missing or invalid cloud settings stop here with a setup error; nothing is read from or
 * written to this browser's storage as a stand-in.
 */
export default function PersonalCloud() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  useSystemTheme();

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_event, value) => setSession(value));
    return () => data.subscription.unsubscribe();
  }, []);

  async function signOut() {
    if (!client) return;
    setSigningOut(true);
    setSignOutError(false);
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) setSignOutError(true);
      else setSession(null);
    } catch {
      setSignOutError(true);
    } finally {
      setSigningOut(false);
    }
  }

  let body: ReactNode;
  if (!client || !repository) {
    body = (
      <Narrow>
        <PageError>
          Cloud setup is missing or invalid, so this preview can’t open. It needs the Supabase project URL and publishable key in the
          web build. No tasks were loaded, and nothing was saved on this device.
        </PageError>
      </Narrow>
    );
  } else if (signingOut) {
    body = (
      <Narrow>
        <Status>Signing out…</Status>
      </Narrow>
    );
  } else if (signOutError) {
    body = (
      <Narrow>
        <PageError>Couldn’t finish signing out. Retry before leaving a shared device.</PageError>
        <div>
          <Button onClick={() => void signOut()}>Retry sign out</Button>
        </div>
      </Narrow>
    );
  } else if (session === undefined) {
    body = (
      <Narrow>
        <Status>Checking sign-in…</Status>
      </Narrow>
    );
  } else if (session) {
    body = <AccessGate key={session.user.id} repo={repository} signOut={() => void signOut()} />;
  } else {
    body = (
      <Narrow>
        <Login supabase={client} />
      </Narrow>
    );
  }

  return body;
}
