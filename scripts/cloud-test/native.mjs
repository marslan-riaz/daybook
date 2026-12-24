// The real Mac app in cloud mode next to the web app in Chrome, both on the local stack, with
// synthetic accounts. `npm run test:native`. Rebuilds the app unless its bundle is of this commit.
//
// The app is a separate build: its own app id (com.daybook.app.cloudtest), data folder and web
// storage, no notification permission, and a page driver that no other build contains. The
// installed Nudge and its data are never opened. The window stays hidden except right after a
// change of storage mode, when the app shows itself.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { root } from './setup.mjs';
import { ACCOUNTS, PASSWORD, startStack } from './stack.mjs';

const ID = 'com.daybook.app.cloudtest';
const PORT = 54390;
const DRIVER = 54391;
const cache = join(root, 'node_modules/.cache');
const bundle = join(root, 'src-tauri/target/release/bundle/macos/Nudge Cloud Test.app');
const binary = join(bundle, 'Contents/MacOS/daybook');
// The app's home for this run. Fixed to /private/tmp and not the caller's HOME or TMPDIR: a restart
// goes through macOS, which then refuses the app folders such as ~/Downloads, even when the terminal
// that started the test may read them. The app could not read its mode there and opened the cloud.
const home = mkdtempSync('/private/tmp/nudge-native-test-');
const appEnv = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home };
const data = join(home, 'Library/Application Support', ID);
mkdirSync(join(home, 'Library/Application Support'), { recursive: true });
const env = {
  ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${PORT}`, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
  VITE_NATIVE_TEST_DRIVER: `http://127.0.0.1:${DRIVER}`,
};

// Which commit the bundle is of, so an old one is never tested by mistake.
const stamp = join(cache, 'native-test/built-from');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const revision = () => `${git('rev-parse', 'HEAD')}${git('status', '--porcelain') ? ' with uncommitted changes' : ''}`;
const digest = () => createHash('sha256').update(readFileSync(binary)).digest('hex');
const current = () => existsSync(binary) && existsSync(stamp) && readFileSync(stamp, 'utf8') === `${revision()}\n${digest()}`;
if (process.argv.includes('--build') || revision().includes(' ') || !current()) {
  execFileSync('npm', ['run', 'tauri', 'build', '--', '--config', 'src-tauri/tauri.cloudtest.conf.json'], { cwd: root, env, stdio: 'inherit' });
  writeFileSync(stamp, `${revision()}\n${digest()}`);
}
console.log(`revision ${revision()}\nbundle   sha256 ${digest()}`);
const id = execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
if (id !== ID) throw new Error(`Refusing to start ${id}: not the isolated test build.`);

let passed = 0;
const failures = [];
const step = async (name, work) => {
  const t = Date.now();
  try { await work(); passed += 1; console.log('ok  ', name, `${((Date.now() - t) / 1000).toFixed(1)}s`); }
  catch (e) { failures.push(name); console.log('FAIL', name, String(e.message ?? e).split('\n').slice(0, 5).join(' | ')); }
};
/** A step the rest depends on: without it, later steps would run in the wrong mode or account. */
const vital = async (name, work) => {
  const before = failures.length;
  await step(name, work);
  if (failures.length > before) throw new Error(`Stopped: "${name}" failed.`);
};
const must = (ok, what) => { if (!ok) throw new Error(what); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, probe, ms = 8000) => {
  const end = Date.now() + ms;
  let last;
  do {
    try { last = await probe(); if (last) return last; } catch (e) { last = e; }
    await sleep(100);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${what}${last instanceof Error ? ` (${last.message})` : ''}`);
};

// ---- the app's page, driven from here ---------------------------------------------------------
let queue = [];
let page = null;
/** Pages of ended runs: macOS lets one ask for steps a moment longer than its app lives. */
const ended = new Set();
let nextId = 0;
const waiting = new Map();
const driver = http.createServer(async (req, res) => {
  const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/next') {
    const from = url.searchParams.get('page');
    if (ended.has(from)) return res.writeHead(410, headers).end('null');
    if (page && page !== from) {
      ended.add(page);
      // The old page took these with it.
      for (const [id, answer] of waiting) if (!queue.some((q) => q.id === id)) answer({ id, error: 'the page was replaced before it answered' });
    }
    page = from;
    for (let i = 0; i < 20 && !queue.length; i++) await sleep(50);
    if (req.socket.destroyed || page !== from) return res.end();
    return res.writeHead(200, headers).end(JSON.stringify(queue.shift() ?? null));
  }
  let body = '';
  // Cut off when the app is stopped or its page reloads.
  try { for await (const c of req) body += c; } catch { return; }
  const reply = JSON.parse(body);
  waiting.get(reply.id)?.(reply);
  res.writeHead(200, headers).end('{}');
});
await new Promise((r) => driver.listen(DRIVER, '127.0.0.1', r));

const HELPERS = `
  const shown = (e) => e.getClientRects().length > 0;
  const wait = async (what, f, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error('No ' + what + ' in: ' + document.body.innerText.slice(0, 300)); await new Promise((r) => setTimeout(r, 50)); } };
  const scope = () => { const d = [...document.querySelectorAll('[role=dialog]')].filter(shown); return d.at(-1) ?? document; };
  const named = (sel, name) => [...scope().querySelectorAll(sel)].find((e) => shown(e) && !e.disabled && (e.getAttribute('aria-label') ?? e.innerText).trim() === name);
  const click = async (name, sel = 'button') => { (await wait(name, () => named(sel, name))).click(); await new Promise((r) => setTimeout(r, 60)); };
  const field = (label) => wait(label, () => [...scope().querySelectorAll('label')].find((l) => shown(l) && l.innerText.trim().startsWith(label))?.querySelector('input,textarea'));
  const fill = async (label, value) => { const e = await field(label); const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); };
  const invoke = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a);
  const text = () => document.body.innerText;
`;
/** Runs code in the app's page and returns its value. */
async function mac(code, ms = 12_000) {
  const step = { id: ++nextId, code: HELPERS + code };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { queue = queue.filter((s) => s !== step); reject(new Error(`The Mac app did not answer: ${code.slice(0, 90)}\n${output.slice(-300)}`)); }, ms);
    waiting.set(step.id, (r) => { clearTimeout(timer); waiting.delete(step.id); if (r.error) reject(new Error(r.error)); else resolve(r.value); });
    queue.push(step);
  });
}
/** A click that makes the page load again: its answer may be lost with the page, so wait for the next page. */
async function macLeaves(code) {
  const before = page;
  await mac(code).catch((e) => { if (!/page was replaced/.test(e.message)) throw e; });
  await until('the page to load again', () => page && page !== before);
}
const sees = async (text, ms = 8000) => {
  try { return await until(`Mac shows "${text}"`, () => mac(`return text().includes(${JSON.stringify(text)})`), ms); } catch (e) {
    throw new Error(`${e.message} | it shows: ${await mac('return text().replace(/\\s+/g, " ").slice(-400)').catch(String)}`);
  }
};
/** The once-a-minute check of the native side, now. */
const check = () => mac(`await invoke('plugin:event|emit', { event: 'cloud-check', payload: null }); await new Promise((r) => setTimeout(r, 400));`);
const nav = (name) => mac(`(await wait('menu ${name}', () => [...document.querySelectorAll('nav button')].find((b) => shown(b) && b.innerText.trim().startsWith('${name}')))).click(); await new Promise((r) => setTimeout(r, 250));`);
const space = (name) => mac(`(await wait('space ${name}', () => [...document.querySelectorAll('[role=radio]')].find((b) => shown(b) && b.innerText.trim() === '${name}' && !b.disabled))).click(); await new Promise((r) => setTimeout(r, 500));`);
const escape = () => mac(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait('closed dialog', () => !document.querySelector('[role=dialog]'));`);
const macAdd = async (title) => {
  await mac(`await click('Add task'); await fill('Task title', ${JSON.stringify(title)}); await click('Add task');`);
  await sees('Task details');
  await escape();
};
const macSignIn = (who) => mac(`await fill('Email', '${ACCOUNTS[who].email}'); await fill('Password', '${PASSWORD}'); await click('Sign in');`);
const alerts = () => mac(`return invoke('reminder_alert_count')`);

let output = '';
const pids = () => { try { return execFileSync('pgrep', ['-f', 'Nudge Cloud Test.app/Contents/MacOS/daybook'], { encoding: 'utf8' }).trim().split('\n').map(Number); } catch { return []; } };
async function quit() {
  for (const pid of pids()) try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  await until('the app to quit', () => pids().length === 0);
  queue = [];
  if (page) ended.add(page);
  page = null;
}
async function launch() {
  const app = spawn(binary, ['--hidden'], { env: appEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [app.stdout, app.stderr]) s.on('data', (d) => (output += d));
  await until('the app to start', () => page, 15_000);
}
const modeFile = join(data, 'storage-mode.json');
/** Presses the switch and waits for the app that macOS restarted: another process, in the mode asked for. */
async function restartInto(button, to) {
  const [before, [pid]] = [page, pids()];
  await macLeaves(`await click('${button}'); (await wait('restart', () => named('button', 'Restart Nudge'))).click();`);
  await until('the restarted app', () => page && page !== before, 15_000);
  const saved = readFileSync(modeFile, 'utf8');
  must(saved === `{"mode":"${to}"}`, `saved ${saved}`);
  must(pids().length === 1 && pids()[0] !== pid, `not one new process: ${pid} -> ${pids()}`);
  const [mode, unreadable] = await mac('return [window.__NUDGE_MODE__, window.__NUDGE_MODE_UNREADABLE__]');
  must(mode === to, `not in ${to} mode${unreadable ? ': the restarted app could not read storage-mode.json' : ''}`);
}
/** The same, then starts the app again hidden, so the rest does not get in the user's way. */
async function switchMode(button, to) {
  await restartInto(button, to);
  await quit();
  await launch();
}
const openFiles = () => {
  must(pids().length === 1, `expected one running test app, found ${pids().length}`);
  return execFileSync('lsof', ['-p', pids().join(','), '-Fn'], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('n')).map((l) => l.slice(1));
};
/** No SQLite file but WebKit's own bookkeeping, which it keeps in its own folder. */
const noDatabase = () => {
  const open = openFiles().filter((f) => /\.db(-|$)/.test(f) && !f.includes(`/Library/WebKit/`));
  must(open.length === 0, `databases open: ${open.join(', ')}`);
};
const databases = () => Object.fromEntries(readdirSync(data).filter((f) => /\.db/.test(f)).sort().map((f) => [f, createHash('sha256').update(readFileSync(join(data, f))).digest('hex')]));
const bridge = (title) => {
  try {
    return { ok: true, text: execFileSync('node', [join(root, 'scripts/daybook-bridge.mjs'), 'create', '--agent', 'Tester', '--title', title, '--date', '2026-12-24', '--dir', join(data, 'bridge'), '--timeout', '8'], { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (e) { return { ok: false, text: `${e.stdout}${e.stderr}` }; }
};
const forget = () => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

// ---- the web app in Chrome ---------------------------------------------------------------------
const CLOUD = 'https://synthetic.supabase.co';
const dist = join(cache, 'native-web-dist');
execFileSync('npx', ['vite', 'build', '--mode', 'personal-cloud', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, VITE_SUPABASE_URL: CLOUD, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic' },
});
const pw = join(cache, 'pw');
if (!existsSync(join(pw, 'node_modules/playwright-core'))) {
  mkdirSync(pw, { recursive: true });
  writeFileSync(join(pw, 'package.json'), '{"private":true}\n');
  execFileSync('npm', ['i', '--no-audit', '--no-fund', '--ignore-scripts', 'playwright-core@1'], { cwd: pw, stdio: 'inherit' });
}
const { chromium } = createRequire(join(pw, 'package.json'))('playwright-core');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
const site = http.createServer((req, res) => {
  const path = join(dist, req.url === '/' ? 'index.html' : new URL(req.url, 'http://x').pathname);
  if (!path.startsWith(dist) || !existsSync(path)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path));
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));

await quit();
const stack = await startStack({ port: PORT });
const sql = async (text, args) => (await stack.db.query(text, args)).rows;
const task = async (title) => (await sql('select * from nudge_tasks where title = $1 and deleted_at is null', [title]));
const grant = (who, ...spaces) => sql('insert into nudge_private.memberships (user_id, workspace_id) select $1, unnest($2::text[])', [ACCOUNTS[who].id, spaces]);
const revoke = (who, name) => sql('delete from nudge_private.memberships where user_id = $1 and workspace_id = coalesce($2, workspace_id)', [ACCOUNTS[who].id, name ?? null]);
const offline = (r) => (r.origin.startsWith('tauri') ? 'drop' : null);
const browser = await chromium.launch({ channel: 'chrome' });
const web = await (await browser.newContext({ viewport: { width: 1320, height: 900 } })).newPage();
web.setDefaultTimeout(6000);
await web.route(`${CLOUD}/**`, async (route) => {
  try { await route.fulfill({ response: await route.fetch({ url: route.request().url().replace(CLOUD, stack.url) }) }); } catch { await route.abort().catch(() => {}); }
});
const webCheck = async () => { await web.evaluate(() => window.dispatchEvent(new Event('focus'))); await web.waitForTimeout(400); };
const main = web.getByRole('main');
const webNotes = async (title, notes) => {
  await main.getByText(title).first().click();
  await web.getByRole('dialog').getByLabel('Notes').fill(notes);
  await web.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await until('the web edit to be saved', async () => (await task(title))[0].notes === notes);
  await web.keyboard.press('Escape');
};

try {
  let localDatabases;
  await launch();

  // ---- local mode is as before ----------------------------------------------------------------
  await vital('starts in local mode, with its own SQLite files and no sign-in', async () => {
    must((await mac('return window.__NUDGE_MODE__')) === 'local', 'not local');
    await nav('Daily Tasks');
    await macAdd('Only on this Mac');
    await sees('Only on this Mac');
    must(openFiles().some((f) => f.startsWith(data) && f.endsWith('daybook.db')), 'SQLite not open');
    must(stack.control.requests.length === 0, 'the cloud was contacted');
  });
  await step('the local bridge works in local mode', async () => {
    const r = bridge('From a local tool');
    must(r.ok, r.text);
  });

  // ---- both transitions, as a user makes them: the restarted app itself, not one started by this test ----------
  const intoCloud = async () => {
    await nav('Settings');
    await restartInto('Use the cloud…', 'cloud');
    await sees('Sign in to Nudge');
    noDatabase();
    must(!(await mac('return text()')).includes('Only on this Mac\n'), 'local tasks shown');
  };
  const intoLocal = async () => {
    await restartInto('Use this Mac only…', 'local');
    await nav('Daily Tasks');
    await sees('Only on this Mac');
    must(openFiles().some((f) => f.startsWith(data) && f.endsWith('daybook.db')), 'SQLite not open');
  };
  await vital('local to cloud to local, twice: each restart lands in the chosen mode, and the local tasks are back', async () => {
    for (let round = 0; round < 2; round++) {
      await intoCloud();
      await intoLocal();
    }
  });
  await vital('a choice the app may not read opens the cloud side, says so, and can be made again', async () => {
    await quit();
    chmodSync(modeFile, 0o000);
    await launch();
    must((await mac('return window.__NUDGE_MODE__')) === 'cloud', 'fell back to local');
    await sees('couldn’t read whether to use the cloud or this Mac');
    noDatabase();
    await intoLocal();
    must(!(await mac('return text()')).includes('couldn’t read'), 'still reported');
    await quit();
    await launch();
  });

  // ---- into cloud mode ----------------------------------------------------------------------------
  await vital('switching to the cloud is confirmed, restarts, and asks to sign in', async () => {
    await nav('Settings');
    await mac(`await click('Use the cloud…'); await click('Cancel');`);
    must((await mac('return window.__NUDGE_MODE__')) === 'local', 'switched without confirmation');
    await switchMode('Use the cloud…', 'cloud');
    localDatabases = databases();
    must(Object.keys(localDatabases).length >= 3, 'no local databases');
    await sees('Sign in to Nudge');
    must(!(await mac('return text()')).includes('Only on this Mac\n'), 'local tasks shown');
  });
  await step('cloud mode cannot reach SQLite, the bridge or the runners, even when asked directly', async () => {
    must((await mac('return window.__NUDGE_MODE__')) === 'cloud', 'not in cloud mode');
    const refused = await mac(`
      const tries = { 'plugin:sql|load': { db: 'sqlite:daybook.db' }, bridge_listening: {}, agent_run_preflight: { selected: '/tmp', configured: '/tmp' },
        agent_account_status: {}, pick_folder: {}, write_safety_backup: { contents: '{}' }, delete_attachment: { storedPath: 'attachments/a/b.png' },
        save_attachment: { taskId: 'a', fileId: 'b', sourcePath: '/tmp/x.png' },
        agent_run_claude_once: { runId: 'a', selected: '/tmp', configured: '/tmp', expectedBase: 'x', prompt: 'x', timeoutSecs: 30 },
        agent_build: { runId: 'a', selected: '/tmp', configured: '/tmp', expectedBase: 'x', prompt: 'x', timeoutSecs: 30 },
        agent_test: { runId: 'a', selected: '/tmp', configured: '/tmp', expectedBase: 'x', expectedTree: 'x', prompt: 'x', ticket: 'x', timeoutSecs: 30 } };
      const out = {};
      for (const [c, a] of Object.entries(tries)) out[c] = await invoke(c, a).then(() => 'ALLOWED', (e) => String(e));
      return out;`);
    for (const [command, answer] of Object.entries(refused)) must(/not available while Nudge uses the cloud|plugin sql not found/.test(answer), `${command}: ${answer}`);
    const r = bridge('Must be refused');
    must(!r.ok && r.text.includes('cloud_mode'), r.text);
    noDatabase();
  });
  await step('nothing but sign-in before an account is open; a wrong password stays out', async () => {
    must((await alerts()) === 0, 'alerts while signed out');
    must(!stack.control.requests.length, 'data requested while signed out');
    await mac(`await fill('Email', '${ACCOUNTS.owner.email}'); await fill('Password', 'wrong'); await click('Sign in');`);
    await sees('Couldn’t sign in');
  });

  // ---- both directions ------------------------------------------------------------------------------
  await vital('both sign in: all spaces for the owner', async () => {
    await macSignIn('owner');
    await sees('All spaces');
    must((await mac(`return [...document.querySelectorAll('[role=radio]')].filter(shown).map((b) => b.innerText.trim()).slice(0, 3).join()`)) === 'Office,Personal,Agents', 'spaces');
    await web.goto(`http://127.0.0.1:${site.address().port}/`);
    await web.getByLabel('Email').fill(ACCOUNTS.owner.email);
    await web.getByLabel('Password').fill(PASSWORD);
    await web.getByRole('button', { name: 'Sign in' }).click();
    await web.getByRole('navigation').getByRole('button', { name: 'Daily Tasks' }).click();
    await nav('Daily Tasks');
  });
  await step('Mac to web: create, edit, complete, reopen', async () => {
    await macAdd('Made on the Mac');
    await webCheck();
    await main.getByText('Made on the Mac').first().waitFor();
    await mac(`await click('Made on the Mac'); await fill('Notes', 'edited on the Mac'); await click('Save changes');`);
    await until('the edit to be saved', async () => (await task('Made on the Mac'))[0].notes === 'edited on the Mac');
    await escape();
    await webCheck();
    await main.getByText('Made on the Mac').first().click();
    await until('the edit on the web', async () => (await web.getByRole('dialog').getByLabel('Notes').inputValue()) === 'edited on the Mac');
    await web.keyboard.press('Escape');
    await mac(`await click('Complete Made on the Mac');`);
    await until('completion saved', async () => (await task('Made on the Mac'))[0].status === 'completed');
    await webCheck();
    await main.getByRole('button', { name: 'Reopen Made on the Mac' }).first().waitFor();
    await mac(`await click('Reopen Made on the Mac');`);
    await until('reopen saved', async () => (await task('Made on the Mac'))[0].status === 'pending');
    await webCheck();
    await main.getByRole('button', { name: 'Complete Made on the Mac' }).first().waitFor();
    must((await task('Made on the Mac'))[0].completed_at === null, 'completion time left behind');
  });
  await step('web to Mac: create, edit, complete, reopen', async () => {
    await web.getByRole('button', { name: 'Add task', exact: true }).first().click();
    await web.getByRole('dialog').getByLabel('Title').fill('Made on the web');
    await web.getByRole('dialog').getByRole('button', { name: 'Add task', exact: true }).click();
    await web.getByText('Task details').waitFor();
    await web.keyboard.press('Escape');
    await check();
    await sees('Made on the web');
    await webNotes('Made on the web', 'edited on the web');
    await check();
    must((await mac(`await click('Made on the web'); return (await field('Notes')).value`)) === 'edited on the web', 'edit not on the Mac');
    await escape();
    await main.getByRole('button', { name: 'Complete Made on the web' }).first().click();
    await until('completion saved', async () => (await task('Made on the web'))[0].status === 'completed');
    await check();
    await mac(`await wait('completed', () => named('button', 'Reopen Made on the web'));`);
    await main.getByRole('button', { name: 'Reopen Made on the web' }).first().click();
    await until('reopen saved', async () => (await task('Made on the web'))[0].status === 'pending');
    await check();
    await mac(`await wait('reopened', () => named('button', 'Complete Made on the web'));`);
  });

  // ---- conflicts ------------------------------------------------------------------------------------
  await step('edits to different fields merge; a clash asks and overwrites nothing by itself', async () => {
    await mac(`await click('Made on the Mac'); await fill('Notes', 'my unsaved words');`);
    await sql(`update nudge_tasks set category = 'From elsewhere' where title = 'Made on the Mac'`);
    await check();
    must((await mac(`return (await field('Notes')).value`)) === 'my unsaved words', 'unsaved words lost');
    await webCheck();
    await webNotes('Made on the Mac', 'the other version');
    await check();
    await sees('notes changed elsewhere');
    must(await mac(`return [...scope().querySelectorAll('button')].find((b) => b.innerText.trim() === 'Save changes').disabled`), 'could save over a clash');
    must((await task('Made on the Mac'))[0].notes === 'the other version', 'overwritten');
    await mac(`await click('Keep my changes'); await click('Save changes');`);
    await until('the chosen version', async () => { const [t] = await task('Made on the Mac'); return t.notes === 'my unsaved words' && t.category === 'From elsewhere'; });
    await escape();
  });

  // ---- network ----------------------------------------------------------------------------------------
  await step('offline: saving fails visibly and nothing goes to SQLite', async () => {
    stack.control.hook = offline;
    await mac(`await click('Add task'); await fill('Task title', 'Written offline'); await click('Add task');`);
    await sees('Couldn’t reach Nudge');
    must((await task('Written offline')).length === 0, 'saved?');
    must(JSON.stringify(databases()) === JSON.stringify(localDatabases), 'SQLite files changed');
    noDatabase();
    await sql(`insert into nudge_tasks (workspace_id, id, title, task_date, week_start) values ('office', gen_random_uuid(), 'Added while the Mac was offline', $1, $1)`, [await mac(`const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')`)]);
  });
  await step('a connection lost halfway through a reload is caught up afterwards', async () => {
    // The change counter still answers, the lists do not.
    stack.control.hook = (r) => (r.origin.startsWith('tauri') && r.path === 'nudge_tasks' ? 'drop' : null);
    await check();
    must(!(await mac('return text()')).includes('Added while the Mac was offline'), 'too early');
    stack.control.hook = null;
    await check();
    await sees('Added while the Mac was offline');
  });
  await step('back online: the same save goes through once', async () => {
    await mac(`await click('Add task');`);
    await sees('Task details');
    await escape();
    must((await task('Written offline')).length === 1, 'not exactly once');
  });

  // ---- restart ------------------------------------------------------------------------------------------
  await step('a restart stays in the cloud, signed in, in the same space', async () => {
    await space('Personal');
    await until('the space to be remembered', async () => (await sql(`select value from nudge_user_settings where key = 'activeWorkspace'`))[0]?.value === 'personal');
    await quit();
    await launch();
    await sees('All spaces', 12_000);
    must((await mac(`return document.querySelector('[role=radio][aria-checked=true]').innerText.trim()`)) === 'Personal', 'another space');
    await space('Office');
    await nav('Daily Tasks');
    await sees('Made on the web');
  });
  await step('a restart without a network shows no tasks, then recovers by itself', async () => {
    await quit();
    stack.control.hook = offline;
    await launch();
    await sees('Couldn’t check your access', 12_000);
    must(!(await mac('return text()')).includes('Made on the'), 'tasks shown');
    stack.control.hook = null;
    await sees('All spaces', 20_000);
  });

  // ---- spaces and notifications ------------------------------------------------------------------------------
  const now = new Date();
  const [today, time] = [`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`];
  const remind = (where, title) => sql(`insert into nudge_reminders (workspace_id, id, title, next_due_date, due_time) values ($1, gen_random_uuid(), $2, $3, $4)`, [where, title, today, time]);
  await step('signing out, even offline, clears notifications and the session', async () => {
    await remind('office', 'Office secret reminder');
    await check();
    await until('the owner’s alert', async () => (await alerts()) > 0);
    const from = output.length;
    // Without the sign-in server: this Mac is signed out all the same.
    stack.control.authDown = true;
    await macLeaves(`await click('Sign out');`);
    await sees('Sign in to Nudge');
    must((await alerts()) === 0, 'alerts left');
    must(output.slice(from).includes('notifications removed'), 'Notification Center not cleared');
    must((await mac(`return Object.keys(localStorage).filter((k) => k.includes('auth-token')).length`)) === 0, 'session kept');
    stack.control.authDown = false;
  });
  await vital('another account sees only its spaces', async () => {
    await grant('two', 'personal', 'agents');
    await remind('personal', 'Personal reminder');
    await remind('agents', 'Agents reminder');
    await macSignIn('two');
    await sees('All spaces');
    for (const screen of ['All spaces', 'Dashboard', 'Daily Tasks', 'Weekly Tasks', 'Calendar', 'Reminders', 'Completed Tasks', 'Settings']) {
      await nav(screen);
      const text = await mac('return text()');
      must(!/Made on the|Office secret|People and access|\nOffice\n/.test(text), `Office on ${screen}`);
    }
  });
  await step('its due reminders notify while the window is hidden', async () => {
    await until('two notifications', () => output.includes('notification: Personal reminder') && output.includes('notification: Agents reminder'), 45_000);
    must(!output.includes('notification: Office secret'), 'notified for a closed space');
    must((await alerts()) === 2, 'alerts');
    const saved = readFileSync(join(data, 'cloud-scheduler.json'), 'utf8');
    must(!saved.includes('Personal reminder'), 'reminder text on disk');
  });
  await step('losing one space drops its reminders, noticed by the once-a-minute check alone', async () => {
    const from = output.length;
    await revoke('two', 'agents');
    await until('one alert left', async () => (await alerts()) === 1, 75_000);
    must(output.slice(from).includes('notifications removed'), 'Notification Center not cleared');
    await remind('agents', 'Agents after revoking');
  });
  await step('losing every space closes the app’s data and stays silent', async () => {
    await revoke('two');
    await check().catch(() => {});
    await sees('no spaces yet');
    must((await alerts()) === 0, 'alerts left');
    const from = output.length;
    await remind('personal', 'Personal after revoking');
    // Longer than the native side's 20-second round.
    await sleep(23_000);
    must(!output.slice(from).includes('notification: '), output.slice(from));
  });

  // ---- back to local ---------------------------------------------------------------------------------------------
  await step('this Mac’s SQLite files are byte for byte as before the cloud', async () => {
    await quit();
    must(JSON.stringify(databases()) === JSON.stringify(localDatabases), 'changed');
  });
  await step('a damaged mode file ends at the sign-in side, not in local tasks', async () => {
    const good = readFileSync(modeFile, 'utf8');
    writeFileSync(modeFile, '{"mode":');
    await launch();
    must((await mac('return window.__NUDGE_MODE__')) === 'cloud', 'fell back to local');
    noDatabase();
    await quit();
    writeFileSync(modeFile, good);
    await launch();
  });
  await step('switching back shows this Mac’s own tasks and none from the cloud', async () => {
    await sees('no spaces yet');
    await switchMode('Use this Mac only…', 'local');
    await nav('Daily Tasks');
    await sees('Only on this Mac');
    must(!/Made on the|Written offline/.test(await mac('return text()')), 'cloud tasks in local mode');
    const r = bridge('Local again');
    must(r.ok, r.text);
  });
  await step('the installed app’s data folder was never opened', async () => {
    must(!openFiles().some((f) => f.includes('/com.daybook.app/')), 'opened');
  });
} finally {
  await quit().catch(() => {});
  await browser.close();
  await stack.stop();
  for (const s of [driver, site]) { s.closeAllConnections(); s.close(); }
  forget();
}
console.log(`native: ${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
