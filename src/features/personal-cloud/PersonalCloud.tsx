import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { configurePilot, pilotRepository, type PilotRepository } from './repository';
import { createIntent, emptyDraft, PilotConflict, PilotInputError, validateDraft, type Draft, type PilotTask } from './model';

const primary = 'min-h-11 rounded-lg bg-accent px-4 py-2 font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50';
const secondary = 'min-h-11 rounded-lg border border-line px-3 py-2 font-medium text-text hover:bg-raised disabled:opacity-50';
const control = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-line-strong bg-panel px-3 py-2 text-text focus-visible:outline-2 focus-visible:outline-focus';
const card = 'rounded-2xl border border-line bg-panel p-4 shadow-card sm:p-5';

const client = configurePilot(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
const repository = client ? pilotRepository(client) : null;

function Shell({ children }: { children: ReactNode }) {
  return <div className="h-full overflow-y-auto bg-bg text-text">
    <main className="mx-auto w-full max-w-2xl px-4 py-6 sm:px-7 sm:py-10">
      <div className="mb-5 flex items-center gap-2 text-sm font-semibold">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-signal" />
        Nudge
        <span className="rounded-full border border-line bg-panel px-2 py-1 text-xs font-normal text-muted">
          Private preview
        </span>
      </div>
      {children}
    </main>
  </div>;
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
  return <form className={card} onSubmit={signIn}>
    <h1 className="font-display text-3xl font-semibold">Sign in to Personal</h1>
    <p className="mb-5 mt-2 text-muted">Use the account invited to this private preview.</p>
    <label className="mb-3 block text-sm font-medium">Email
      <input name="email" type="email" autoComplete="username" required className={control} />
    </label>
    <label className="mb-4 block text-sm font-medium">Password
      <input name="password" type="password" autoComplete="current-password" required className={control} />
    </label>
    {error && <p className="mb-3 text-sm text-urg" role="alert">{error}</p>}
    <button className={primary} disabled={busy} type="submit">{busy ? 'Signing in…' : 'Sign in'}</button>
  </form>;
}

function TaskFields({ fields, change, busy }: {
  fields: Draft;
  change: (next: Draft) => void;
  busy: boolean;
}) {
  return <>
    <label className="block text-sm font-medium">Task title
      <input className={control} maxLength={160} required disabled={busy} value={fields.title}
        onChange={(event) => change({ ...fields, title: event.currentTarget.value })} />
    </label>
    <label className="block text-sm font-medium">Due date <span className="font-normal text-muted">(optional)</span>
      <input type="date" className={control} disabled={busy} value={fields.dueOn}
        onChange={(event) => change({ ...fields, dueOn: event.currentTarget.value })} />
    </label>
    <label className="block text-sm font-medium">Note <span className="font-normal text-muted">(optional)</span>
      <textarea rows={2} className={control} maxLength={2000} disabled={busy} value={fields.note}
        onChange={(event) => change({ ...fields, note: event.currentTarget.value })} />
    </label>
  </>;
}

function TaskList({ repo }: { repo: PilotRepository }) {
  const [tasks, setTasks] = useState<PilotTask[] | null>(null);
  const [newTask, setNewTask] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState<{ base: PilotTask; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState('');
  const [writeError, setWriteError] = useState('');
  const [writeStatus, setWriteStatus] = useState('');
  const [completed, setCompleted] = useState(false);
  const lastIntent = useRef<{ id: string; signature: string } | undefined>(undefined);
  const inFlight = useRef(false);
  const readVersion = useRef(0);

  const reload = useCallback(async () => {
    const request = ++readVersion.current;
    try {
      const next = await repo.list();
      if (request !== readVersion.current) return;
      setTasks(next);
      setReadError('');
    } catch {
      if (request === readVersion.current) setReadError('Couldn’t load the latest tasks. Check your connection and refresh.');
    }
  }, [repo]);

  useEffect(() => {
    void reload();
    const onFocus = () => { if (!document.hidden) void reload(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = window.setInterval(onFocus, 15_000);
    return () => {
      readVersion.current++;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.clearInterval(timer);
    };
  }, [reload]);

  async function save(action: () => Promise<void>, success: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setWriteError('');
    setWriteStatus('');
    try {
      await action();
      await reload();
      setWriteStatus(success);
    } catch (error) {
      if (error instanceof PilotConflict) {
        setWriteError(error.message);
        await reload();
      } else {
        setWriteError(error instanceof PilotInputError ? error.message : 'Couldn’t confirm the save. Your draft is still here; try again.');
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(async () => {
      lastIntent.current = createIntent(lastIntent.current, validateDraft(newTask), () => crypto.randomUUID());
      await repo.create(lastIntent.current.id, newTask);
      lastIntent.current = undefined;
      setNewTask(emptyDraft);
      setCompleted(false);
    }, 'Task added.');
  }

  function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const snapshot = editing;
    void save(async () => {
      await repo.update(snapshot.base, snapshot.draft, snapshot.base.completed);
      setEditing(null);
    }, 'Task updated.');
  }

  const listed = tasks?.filter((task) => task.completed === completed) ?? [];
  const latestEdit = tasks?.find((task) => task.id === editing?.base.id);
  const editStale = Boolean(editing && latestEdit && latestEdit.revision !== editing.base.revision);

  return <>
    <section aria-labelledby="create-task" className={card}>
      <h2 id="create-task" className="mb-3 font-display text-xl font-semibold">Add a task</h2>
      <form onSubmit={add} className="space-y-3">
        <TaskFields fields={newTask} change={setNewTask} busy={busy} />
        <button className={primary} disabled={busy} type="submit">Add task</button>
      </form>
    </section>

    <div className="mt-4 space-y-2 text-sm">
      {writeError && <p role="alert" className="text-urg">{writeError}</p>}
      {writeStatus && <p role="status" className="text-ok">{writeStatus}</p>}
      {readError && <p role="alert" className="text-urg">{readError}</p>}
    </div>

    {editing && <section className={`${card} my-4`} aria-labelledby="edit-task">
      <h2 className="mb-3 font-display text-xl font-semibold" id="edit-task">Edit task</h2>
      {editStale && latestEdit && <div className="mb-3 rounded-lg border border-line bg-warn-bg p-3">
        <p className="mb-2 text-sm text-warn">This task changed on another device. Your draft is below. Loading the newer version replaces this draft.</p>
        <button type="button" className={secondary} disabled={busy}
          onClick={() => setEditing({ base: latestEdit, draft: latestEdit })}>Load newer version</button>
      </div>}
      <form onSubmit={edit} className="space-y-3">
        <TaskFields fields={editing.draft} change={(draft) => setEditing({ base: editing.base, draft })} busy={busy} />
        <div className="flex flex-wrap gap-2">
          <button className={primary} type="submit" disabled={busy || editStale}>Save changes</button>
          <button className={secondary} type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
        </div>
      </form>
    </section>}

    <section className="mt-6" aria-labelledby="tasks-heading">
      <h2 className="sr-only" id="tasks-heading">Personal tasks</h2>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className={completed ? secondary : primary} aria-pressed={!completed} type="button"
          onClick={() => setCompleted(false)}>Open</button>
        <button className={completed ? primary : secondary} aria-pressed={completed} type="button"
          onClick={() => setCompleted(true)}>Completed</button>
        <button className={`${secondary} ml-auto`} disabled={busy} type="button" onClick={() => void reload()}>Refresh</button>
      </div>
      {tasks === null && !readError && <p role="status" className="text-muted">Loading tasks…</p>}
      {tasks !== null && !listed.length && <p className="text-muted">{completed ? 'No completed tasks yet.' : 'No open tasks.'}</p>}
      <ul className="space-y-2">
        {listed.map((task) => <li key={task.id} className={card}>
          <h3 className="break-words font-semibold">{task.title}</h3>
          {task.dueOn && <p className="mt-1 text-sm text-muted">Due <time dateTime={task.dueOn}>{task.dueOn}</time></p>}
          {task.note && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{task.note}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={secondary} type="button" disabled={busy || Boolean(editing)}
              onClick={() => setEditing({ base: task, draft: task })}>Edit<span className="sr-only"> {task.title}</span></button>
            <button className={secondary} type="button" disabled={busy}
              onClick={() => void save(async () => {
                await repo.update(task, task, !task.completed);
              }, task.completed ? 'Task reopened.' : 'Task completed.')}>
              {task.completed ? 'Reopen' : 'Complete'}<span className="sr-only"> {task.title}</span>
            </button>
          </div>
        </li>)}
      </ul>
    </section>
  </>;
}

function AccessGate({ repo, signOut }: { repo: PilotRepository; signOut: () => void }) {
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied' | 'error'>('checking');
  useEffect(() => {
    let current = true;
    void repo.allowed().then((allowed) => {
      if (current) setAccess(allowed ? 'allowed' : 'denied');
    }).catch(() => {
      if (current) setAccess('error');
    });
    return () => { current = false; };
  }, [repo]);
  return <>
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl font-semibold">Personal tasks</h1>
        <p className="mt-1 text-sm text-muted">This preview is separate from your Mac workspaces.</p>
      </div>
      <button className={secondary} type="button" onClick={signOut}>Sign out</button>
    </header>
    {access === 'allowed' && <TaskList repo={repo} />}
    {access === 'checking' && <p role="status" className="text-muted">Checking account access…</p>}
    {access === 'denied' && <p role="alert" className="text-urg">This account isn’t invited to the preview.</p>}
    {access === 'error' && <p role="alert" className="text-urg">Couldn’t check your access. Refresh or sign out and try again.</p>}
  </>;
}

export default function PersonalCloud() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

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

  return <Shell>
    {!client || !repository
      ? <p className={card} role="alert">This preview isn’t connected. No local tasks were loaded.</p>
      : signingOut
        ? <p role="status" className="text-muted">Signing out…</p>
        : signOutError
          ? <div className={card}><p className="mb-3 text-urg" role="alert">Couldn’t finish signing out. Retry before leaving a shared device.</p>
            <button className={secondary} type="button" onClick={() => void signOut()}>Retry sign out</button></div>
          : session === undefined
            ? <p role="status" className="text-muted">Checking sign-in…</p>
            : session
              ? <AccessGate key={session.user.id} repo={repository} signOut={() => void signOut()} />
              : <Login supabase={client} />}
  </Shell>;
}
