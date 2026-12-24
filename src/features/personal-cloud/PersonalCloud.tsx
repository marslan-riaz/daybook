import { LogOut } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { PageError, Sheet } from '@/components/ui/page';
import { connectHosted } from '@/data';
import { configureCloud, listIdentities, readAccess, setAccess } from '@/data/hosted';
import { createSupabaseRepositories, userPreferences } from '@/data/repositories/supabase';
import { StorageSwitch } from '@/features/settings/StorageSettings';
import { allowCloudNotifications, clearCloudNotifications, onCloudCheck } from '@/platform/background';
import { isMacCloud, macModeUnreadable } from '@/platform/runtime';
import { useAccountStore } from '@/stores/accountStore';

const client = configureCloud();

// Not imported here: the app's stores read the open workspace when they load (see HostedApp).
const HostedApp = lazy(() => import('./HostedApp'));

/** Light or dark from the device, until the signed-in person's own theme is known. */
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
  useSystemTheme();
  return (
    <div className="h-full overflow-y-auto bg-bg text-text">
      <main className="px-4 pt-5 pb-8 sm:px-8 sm:pt-7">
        <div className="mx-auto flex w-full max-w-md flex-col gap-4 pt-[8vh]">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-signal" />
            Nudge
            <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-xs font-normal text-muted">Private workspace</span>
          </div>
          {children}
          {isMacCloud ? (
            <div className="mt-4 flex flex-col items-start gap-3 border-t border-line pt-4 text-[13px] text-muted">
              <span role={macModeUnreadable ? 'alert' : undefined}>
                {macModeUnreadable
                  ? 'Nudge couldn’t read whether to use the cloud or this Mac, so it opened the cloud. The tasks kept on this Mac are unchanged. Choose “Use this Mac only” to see them.'
                  : 'Nudge is set to use the cloud on this Mac. The tasks kept on this Mac are separate and unchanged.'}
              </span>
              <StorageSwitch to="local" />
            </div>
          ) : null}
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
            Sign in to Nudge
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

/** Mac: nothing of the account may keep notifying once it is signed out or has no spaces. */
const stopNotifications = () =>
  clearCloudNotifications({ pause: true }).catch((error) => console.error('Could not clear notifications', error));

type Access = 'checking' | 'open' | 'none' | 'error';

/** Finds out which spaces the account may open, connects them, then loads the app. */
function AccessGate({ supabase, user, signOut }: { supabase: SupabaseClient; user: User; signOut: () => void }) {
  const [access, setAccessState] = useState<Access>('checking');
  const [attempt, setAttempt] = useState(0);
  const { id, email } = user;

  useEffect(() => {
    let current = true;
    (async () => {
      const { isOwner, workspaces } = await readAccess(supabase);
      if (!current) return;
      if (workspaces.length === 0) {
        await stopNotifications();
        return current ? setAccessState('none') : undefined;
      }
      const preferences = userPreferences(supabase, id);
      const { activeWorkspace } = await preferences.getAll();
      if (!current) return;
      connectHosted(
        { workspaces: workspaces.map((w) => w.id), open: (workspace) => createSupabaseRepositories(supabase, workspace), preferences },
        activeWorkspace,
      );
      useAccountStore.setState({
        account: {
          email: email ?? '',
          isOwner,
          signOut,
          listIdentities: () => listIdentities(supabase),
          setAccess: (userId, workspace, granted) => setAccess(supabase, userId, workspace, granted),
        },
      });
      allowCloudNotifications();
      setAccessState('open');
    })().catch(() => current && setAccessState('error'));
    return () => {
      current = false;
    };
    // `signOut` is recreated on every render but always does the same.
  }, [supabase, id, email, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Offline at launch, for example when the Mac starts Nudge before it has a network: keep trying.
  useEffect(() => {
    if (access !== 'error') return;
    const retry = () => setAttempt((n) => n + 1);
    const timer = window.setInterval(retry, 15_000);
    window.addEventListener('online', retry);
    const stopListening = onCloudCheck(retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
      stopListening();
    };
  }, [access]);

  if (access === 'open') {
    return (
      <Suspense
        fallback={
          <Narrow>
            <Status>Opening your spaces…</Status>
          </Narrow>
        }
      >
        <HostedApp client={supabase} />
      </Suspense>
    );
  }
  return (
    <Narrow>
      {access === 'checking' ? <Status>Checking account access…</Status> : null}
      {access === 'none' ? <PageError>This account has no spaces yet. Ask the owner to give you access, then check again.</PageError> : null}
      {access === 'error' ? <PageError>Couldn’t check your access. Check your connection and try again.</PageError> : null}
      {access !== 'checking' ? (
        <div className="flex gap-2">
          <Button
            onClick={() => {
              setAccessState('checking');
              setAttempt((n) => n + 1);
            }}
          >
            Check again
          </Button>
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
 * The hosted web app: Supabase sign-in, then the same screens as on the Mac with the account's
 * spaces from the cloud.
 * Missing or invalid cloud settings stop here with a setup error; nothing is read from or
 * written to this browser's storage as a stand-in.
 */
export default function PersonalCloud() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  useEffect(() => {
    if (!client) return;
    let signedInAs: string | null = null;
    const { data } = client.auth.onAuthStateChange((_event, value) => {
      // Signed out or changed account, here or in another tab: start over, so nothing of the
      // previous account stays in memory.
      if (signedInAs && value?.user.id !== signedInAs) return void stopNotifications().then(() => window.location.reload());
      if (!value) void stopNotifications();
      signedInAs = value?.user.id ?? null;
      setSession(value);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function signOut() {
    if (!client) return;
    setSigningOut(true);
    setSignOutError(false);
    try {
      // First, so they stop even if the server cannot be reached.
      await stopNotifications();
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) setSignOutError(true);
      else window.location.reload();
    } catch {
      setSignOutError(true);
    } finally {
      setSigningOut(false);
    }
  }

  let body: ReactNode;
  if (!client) {
    body = (
      <Narrow>
        <PageError>
          Cloud setup is missing or invalid, so Nudge can’t open. It needs the Supabase project URL and publishable key in the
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
    body = <AccessGate key={session.user.id} supabase={client} user={session.user} signOut={() => void signOut()} />;
  } else {
    body = (
      <Narrow>
        <Login supabase={client} />
      </Narrow>
    );
  }

  return body;
}
