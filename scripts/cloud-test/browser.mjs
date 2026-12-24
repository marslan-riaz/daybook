// The hosted build in a real Chrome against the local stack, with synthetic accounts, served
// with the production response headers. `npm run test:hosted`. Screenshots: node_modules/.cache/hosted-shots.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from './setup.mjs';
import { ACCOUNTS, PASSWORD, startStack } from './stack.mjs';
import { createClient } from '@supabase/supabase-js';
import { runNextApproved } from '../team-runner/worker.mts';
import { markSynthetic, unconfined } from '../team-runner/testing/unconfined.mts';

const CLOUD = 'https://synthetic.supabase.co';
const PLAYWRIGHT = '1';
const cache = join(root, 'node_modules/.cache');
const pw = join(cache, 'pw');
const dist = join(cache, 'web-dist');
const shots = join(cache, 'hosted-shots');

if (!existsSync(join(pw, 'node_modules/playwright-core'))) {
  mkdirSync(pw, { recursive: true });
  writeFileSync(join(pw, 'package.json'), '{"private":true}\n');
  execFileSync('npm', ['i', '--no-audit', '--no-fund', '--ignore-scripts', `playwright-core@${PLAYWRIGHT}`], { cwd: pw, stdio: 'inherit' });
}
const { chromium } = createRequire(join(pw, 'package.json'))('playwright-core');
const part = process.argv[2];
if (!part) {
  execFileSync('npx', ['vite', 'build', '--mode', 'personal-cloud', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: root, stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, VITE_SUPABASE_URL: CLOUD, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic' },
  });
}
if (!part) {
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  // Each part has its own database, so they can run side by side.
  const codes = await Promise.all(['flows', 'controls', 'screens', 'sync', 'runner'].map((name) => new Promise((done) => {
    spawn(process.execPath, [fileURLToPath(import.meta.url), name], { stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', done);
  })));
  process.exit(codes.some((c) => c !== 0) ? 1 : 0);
}

const headers = Object.fromEntries(JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')).headers[0].headers.map((h) => [h.key, h.value]));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
const site = http.createServer((req, res) => {
  const path = join(dist, new URL(req.url, 'http://x').pathname === '/' ? 'index.html' : new URL(req.url, 'http://x').pathname);
  if (!path.startsWith(dist) || !existsSync(path)) return res.writeHead(404).end();
  res.writeHead(200, { ...headers, 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path));
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${site.address().port}/`;

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else { failures.push(name); console.log('FAIL', name, detail); }
};
const step = async (name, work) => {
  try { await work(); check(name, true); } catch (e) { check(name, false, String(e.message ?? e).split('\n').slice(0, 6).join(' | ')); }
};

const stack = await startStack();
const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];

async function open(width, height = 844) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 768, acceptDownloads: true, reducedMotion: 'reduce' });
  await context.route(`${CLOUD}/**`, async (route) => {
    const r = route.request();
    try {
      await route.fulfill({ response: await route.fetch({ url: r.url().replace(CLOUD, stack.url) }) });
    } catch { await route.abort().catch(() => {}); }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security|Uncaught|React/.test(m.text())) problems.push(m.text()); });
  await page.goto(url);
  return page;
}
async function signIn(page, who) {
  await page.getByLabel('Email').fill(ACCOUNTS[who].email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
const sql = async (text, args) => (await stack.db.query(text, args)).rows;
const nav = async (page, name) => {
  if (page.viewportSize().width < 768) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('navigation').getByRole('button', { name, exact: false }).first().click();
  await page.waitForTimeout(350);
};
const space = async (page, name) => {
  if (page.viewportSize().width < 768) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('radio', { name }).click();
  await page.getByText(/^Opening /).waitFor({ state: 'detached' });
  await page.waitForTimeout(300);
};
/** Nothing wider than the window, and nothing clipped off its side. */
const fits = (page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const main = document.querySelector('main');
  if (main.scrollWidth > main.clientWidth + 1 || document.documentElement.scrollWidth > w) {
    const wide = [...main.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > w + 1).slice(0, 3);
    return wide.map((e) => `${e.tagName}.${String(e.className).slice(0, 70)}`).join(' ; ') || `scroll ${main.scrollWidth}`;
  }
  return '';
});

const seedSpaces = () => sql("insert into nudge_tasks (workspace_id, id, title, task_date, week_start, estimated_minutes, priority) select w, gen_random_uuid(), 'Secret of ' || w || ' with quite a long title that has to be shortened somewhere', current_date - o, date_trunc('week', current_date)::date, 90, 'high' from unnest(array['office','personal','agents']) w, unnest(array[0, 3]) o");

const SCREENS = ['All spaces', 'Dashboard', 'Daily Tasks', 'Weekly Tasks', 'Quick Import', 'Calendar', 'Reminders', 'Completed Tasks', 'Settings'];

try {
  if (part === 'runner') {
    const fixture=mkdtempSync(join(cache,'runner-ui-'));
    try {
      const repo=join(fixture,'repo'),runRoot=join(fixture,'state'),workRoot=join(fixture,'work');for(const dir of [repo,runRoot,workRoot])mkdirSync(dir);await markSynthetic(fixture);
      const git=execFileSync('/bin/sh',['-c','command -v git'],{encoding:'utf8'}).trim();
      const g=(...args)=>execFileSync(git,['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
      g('init','-q');g('config','user.email','synthetic@example.test');g('config','user.name','Synthetic');
      writeFileSync(join(repo,'check.mjs'),'console.log("SYNTHETIC_UI_OK")');g('add','.');g('commit','-qm','fixture');
      const revision=g('rev-parse','HEAD');
      await sql("insert into nudge_private.memberships(user_id,workspace_id) values($1,'agents')",[ACCOUNTS.worker.id]);
      const [task]=await sql("insert into nudge_tasks(workspace_id,id,title,task_date,week_start) values('agents',gen_random_uuid(),'Synthetic runner approval',current_date,date_trunc('week',current_date)::date) returning id");
      const page=await open(390);await signIn(page,'owner');await page.getByRole('button',{name:'Menu',exact:true}).waitFor();
      await space(page,'Agents');await nav(page,'Daily Tasks');await page.getByRole('button',{name:/Synthetic runner approval/}).first().click();
      const panel=page.getByRole('region',{name:'Nudge Team verification'});
      await step('mobile owner registers Agents-only worker and approves exact commit',async()=>{
        await page.getByLabel('Runner account').selectOption(ACCOUNTS.worker.id);
        await panel.getByRole('button',{name:'Register this runner'}).click();
        await panel.getByRole('button',{name:'Revoke runner registration'}).waitFor();
        await page.getByLabel('Registered project key').fill('demo');
        await page.getByLabel('Registered test profile').fill('quick');
        await page.getByLabel('Exact commit (40 characters)').fill(revision);
        await panel.getByRole('button',{name:'Approve automated checks'}).click();
        await panel.getByText('queued',{exact:true}).waitFor();
        const rows=await sql('select revision,status from nudge_private.runner_jobs where task_id=$1',[task.id]);
        if(rows.length!==1||rows[0].revision!==revision||rows[0].status!=='queued')throw new Error('approval missing');
      });
      await step('worker claims exact approved revision and returns same-ticket evidence',async()=>{
        const c=createClient(stack.url,stack.key,{auth:{persistSession:false,autoRefreshToken:false}});
        const auth=await c.auth.signInWithPassword({email:ACCOUNTS.worker.email,password:PASSWORD});if(auth.error)throw auth.error;
        const result=await runNextApproved(c,{git,runRoot,workRoot,projects:{demo:{repo,profiles:{quick:{commands:[{program:process.execPath,args:['check.mjs'],timeoutMs:10000}]}}}}},{isolation:unconfined});
        if(result.status!=='verified'||result.testedRevision!==revision)throw new Error(JSON.stringify(result));
        await panel.getByRole('button',{name:'Refresh',exact:true}).click();
        await panel.getByText('verified',{exact:true}).waitFor();
        const comments=await sql('select body from nudge_comments where task_id=$1',[task.id]);
        if(comments.length!==1||!comments[0].body.includes('Automated checks'))throw new Error('comment missing');
      });
      await step('worker can view task but cannot see owner approval controls',async()=>{
        const w=await open(1320);await signIn(w,'worker');await w.getByRole('navigation').waitFor();
        await nav(w,'Daily Tasks');await w.getByRole('button',{name:/Synthetic runner approval/}).first().click();
        await w.getByText('Task details').waitFor();
        if(await w.getByRole('region',{name:'Nudge Team verification'}).count())throw new Error('owner control visible to worker');
        await w.getByText(/Automated checks \(not independent Codex review\): VERIFIED/).waitFor();
        await w.context().close();
      });
      await page.context().close();
    } finally {rmSync(fixture,{recursive:true,force:true});}
  } else if (part === 'flows') {
  // ---- access -------------------------------------------------------------------------
  const signedOut = await open(1320);
  await step('signed out: only the sign-in form', async () => {
    await signedOut.getByRole('heading', { name: 'Sign in to Nudge' }).waitFor();
    if (await signedOut.getByRole('navigation').count()) throw new Error('sidebar shown');
    if (stack.control.requests.length) throw new Error('data requested while signed out');
  });
  await step('an account without spaces sees no app', async () => {
    await signIn(signedOut, 'stranger');
    await signedOut.getByText('no spaces yet').waitFor();
  });
  await signedOut.context().close();

  const page = await open(1320, 900);
  await signIn(page, 'owner');
  await page.getByRole('navigation').waitFor();
  await step('owner grants spaces in Settings', async () => {
    await nav(page, 'Settings');
    await page.getByRole('group', { name: `Spaces for ${ACCOUNTS.one.email}` }).getByRole('button', { name: 'Office' }).click();
    await page.waitForTimeout(300);
    const two = page.getByRole('group', { name: `Spaces for ${ACCOUNTS.two.email}` });
    await two.getByRole('button', { name: 'Personal' }).click();
    await page.waitForTimeout(300);
    await two.getByRole('button', { name: 'Agents' }).click();
    await page.waitForTimeout(300);
    const rows = await sql('select count(*)::int n from nudge_private.memberships');
    if (rows[0].n !== 3) throw new Error(`${rows[0].n} grants`);
  });

  // ---- slice 1 ------------------------------------------------------------------------
  await step('add a task with every field', async () => {
    await space(page, 'Office');
    await nav(page, 'Daily Tasks');
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Title').fill('Synthetic report');
    await d.getByLabel('Description').fill('Line one\n\nLine two');
    await d.getByLabel('Start time').fill('09:30');
    await d.getByLabel('Category').fill('Work');
    await d.getByRole('radio', { name: 'Urgent' }).click();
    await d.getByLabel('Notes').fill('remember');
    await d.getByRole('button', { name: 'Add task' }).click();
    await page.getByText('Task details').waitFor();
    await page.keyboard.press('Escape');
    const [t] = await sql("select * from nudge_tasks where title = 'Synthetic report'");
    if (t.workspace_id !== 'office' || t.priority !== 'urgent' || t.start_time !== '09:30' || t.notes !== 'remember') throw new Error(JSON.stringify(t));
  });
  await step('timer starts and stops', async () => {
    await page.getByRole('button', { name: 'Start timer for Synthetic report' }).first().click();
    await page.getByRole('button', { name: 'Stop timer for Synthetic report' }).first().click();
    await page.getByRole('button', { name: 'Start timer for Synthetic report' }).first().waitFor();
    const [t] = await sql("select actual_minutes from nudge_tasks where title = 'Synthetic report'");
    if (t.actual_minutes !== 1) throw new Error(`${t.actual_minutes}`);
  });
  await step('the same task on Dashboard, Weekly, Calendar and Search', async () => {
    for (const name of ['Dashboard', 'Weekly Tasks', 'Calendar']) {
      await nav(page, name);
      await page.getByRole('main').getByText('Synthetic report').first().waitFor();
    }
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByLabel('Search tasks and reminders').fill('line two');
    await page.getByRole('dialog').getByText('Synthetic report').click();
    await page.getByText('Task details').waitFor();
  });
  await step('unsaved edits survive a change from another device', async () => {
    const d = page.getByRole('dialog');
    await d.getByLabel('Notes').fill('my edit');
    await sql("update nudge_tasks set category = 'Elsewhere' where title = 'Synthetic report'");
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Elsewhere'));
    if ((await d.getByLabel('Notes').inputValue()) !== 'my edit') throw new Error('edit lost');
    await sql("update nudge_tasks set notes = 'their edit' where title = 'Synthetic report'");
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await d.getByText('notes changed elsewhere').waitFor();
    if (await d.getByRole('button', { name: 'Save changes' }).isEnabled()) throw new Error('save allowed during a clash');
    await d.getByRole('button', { name: 'Keep my changes' }).click();
    await d.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForTimeout(500);
    const [t] = await sql("select notes, category from nudge_tasks where title = 'Synthetic report'");
    if (t.notes !== 'my edit' || t.category !== 'Elsewhere') throw new Error(JSON.stringify(t));
  });
  await step('attach an image and see it', async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('dialog').getByRole('button', { name: 'Add image' }).click();
    await (await chooser).setFiles(join(root, 'public/favicon.png'));
    const img = page.getByRole('dialog').getByRole('img', { name: 'favicon.png' });
    await img.waitFor();
    if (!(await img.evaluate((i) => i.complete && i.naturalWidth > 0))) throw new Error('image blocked');
    await page.keyboard.press('Escape');
  });
  await step('drag on the weekly board', async () => {
    await sql("insert into nudge_tasks (workspace_id, id, title, week_start) select 'office', gen_random_uuid(), 'Drag me', week_start from nudge_tasks where title = 'Synthetic report'");
    await nav(page, 'Weekly Tasks');
    const from = await page.getByText('Drag me').first().boundingBox();
    const to = await page.getByRole('region', { name: 'Tuesday' }).locator('ul').boundingBox();
    await page.mouse.move(from.x + 10, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + 10, { steps: 12 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(500);
    const [t] = await sql("select extract(isodow from task_date)::int d from nudge_tasks where title = 'Drag me'");
    if (t.d !== 2) throw new Error(`day ${t.d}`);
  });
  await step('complete, find in Completed Tasks, reopen', async () => {
    await nav(page, 'Daily Tasks');
    await page.getByRole('button', { name: 'Complete Synthetic report' }).click();
    await page.getByRole('button', { name: 'Reopen Synthetic report' }).waitFor();
    await nav(page, 'Completed Tasks');
    await page.getByText('Synthetic report').waitFor();
    await page.getByRole('button', { name: 'Reopen' }).click();
    await page.getByText('Synthetic report').waitFor({ state: 'detached' });
  });

  // ---- slice 2 ------------------------------------------------------------------------
  await step('Quick Import adds tasks and reminders, and flags duplicates', async () => {
    await nav(page, 'Quick Import');
    const text = '1. Import alpha (8)\n2. Import beta ()\n\nFollowups\n1. Reply from design';
    for (const round of [1, 2]) {
      await page.getByLabel('Text to import').fill(text);
      await page.getByRole('button', { name: 'Preview' }).click();
      if (round === 1) await page.getByRole('button', { name: 'Add 3 items' }).click();
      else await page.getByText('look like duplicates').waitFor();
      if (round === 1) await page.getByText('Added 2 tasks and 1 reminder.').waitFor();
    }
  });
  await step('reminders: snooze, mark as sent, got a reply', async () => {
    await nav(page, 'Reminders');
    await page.getByRole('button', { name: 'Got a reply' }).waitFor();
    await page.getByRole('main').getByRole('button', { name: /sent|done/i }).first().click();
    await page.waitForTimeout(400);
    const [r] = await sql("select last_sent_at, next_due_date > current_date - 1 later from nudge_reminders");
    if (!r.last_sent_at) throw new Error('not marked');
    await page.getByRole('button', { name: 'Got a reply' }).click();
    await page.waitForTimeout(400);
    if ((await sql('select status from nudge_reminders'))[0].status !== 'replied') throw new Error('not replied');
  });
  await step('add a reminder', async () => {
    await page.getByRole('button', { name: 'Add reminder' }).click();
    const d = page.getByRole('dialog');
    await d.locator('input').first().fill('Synthetic follow-up');
    await d.getByRole('button', { name: /Add reminder/ }).click();
    await page.getByRole('main').getByText('Synthetic follow-up').waitFor();
  });
  await step('make a task repeat', async () => {
    await nav(page, 'Daily Tasks');
    await page.getByRole('main').getByText('Synthetic report').first().click();
    const d = page.getByRole('dialog');
    await d.getByRole('button', { name: 'Make it repeat' }).click();
    await d.getByRole('button', { name: 'Apply' }).click();
    await d.getByRole('button', { name: 'Stop repeating' }).waitFor();
    await page.keyboard.press('Escape');
    await nav(page, 'Calendar');
    await page.waitForTimeout(800);
    const rows = await sql("select occurrence_date, count(*)::int n from nudge_tasks where title = 'Synthetic report' group by 1");
    if (rows.length < 2 || rows.some((r) => r.n > 1)) throw new Error(JSON.stringify(rows));
  });
  await step('end-of-day note saves while switching space', async () => {
    await nav(page, 'Daily Tasks');
    stack.control.hook = (r) => (r.path === 'nudge_notes' && r.method === 'POST' ? new Promise((d) => setTimeout(d, 600)) : null);
    await page.getByRole('textbox', { name: 'End-of-day note' }).fill('Office note');
    await space(page, 'Personal');
    await page.waitForTimeout(700);
    stack.control.hook = null;
    const rows = await sql('select workspace_id, note from nudge_notes');
    if (JSON.stringify(rows) !== '[{"workspace_id":"office","note":"Office note"}]') throw new Error(JSON.stringify(rows));
    await nav(page, 'Daily Tasks');
    if (await page.getByRole('textbox', { name: 'End-of-day note' }).inputValue()) throw new Error('note shown in Personal');
    if (await page.getByText('Synthetic report').count()) throw new Error('Office task shown in Personal');
    await space(page, 'Office');
  });
  await step('leave from the Calendar', async () => {
    await nav(page, 'Calendar');
    await page.getByRole('button', { name: 'Add leave' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Add leave|Save/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    if ((await sql('select 1 from nudge_leaves')).length !== 1) throw new Error('no leave');
    await sql("update nudge_leaves set deleted_at = now()");
  });
  await step('Excel export, backup and CSV download', async () => {
    const saved = async (press) => { const d = page.waitForEvent('download'); await press(); return (await d).suggestedFilename(); };
    await page.getByRole('button', { name: 'Export to Excel' }).click();
    const names = [await saved(() => page.getByRole('button', { name: 'Export .xlsx' }).click())];
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
    await nav(page, 'Settings');
    names.push(await saved(() => page.getByRole('button', { name: 'Back up (JSON)' }).click()));
    names.push(await saved(() => page.getByRole('button', { name: 'Export tasks (CSV)' }).click()));
    if (names.map((n) => extname(n)).join() !== '.xlsx,.json,.csv') throw new Error(names.join());
  });
  await step('settings are kept: theme and name', async () => {
    await page.getByRole('radio', { name: 'Dark' }).click();
    await page.getByLabel('Your name').pressSequentially('Sam', { delay: 20 });
    await page.waitForTimeout(500);
    await page.reload();
    await page.getByText(/, Sam/).waitFor();
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') throw new Error('theme lost');
  });
  await step('no controls that only work on the Mac', async () => {
    await space(page, 'Agents');
    await nav(page, 'Settings');
    await page.getByText('work only in the Mac app').waitFor();
    for (const t of ['Launch at startup', 'Send a test notification', '⌘Q', 'Billing']) {
      if (await page.getByText(t, { exact: false }).filter({ hasNotText: 'work only in the Mac app' }).count()) throw new Error(t);
    }
    await space(page, 'Office');
  });
  await step('nothing of the user’s is kept in browser storage', async () => {
    const keys = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]);
    if (keys.some((k) => !/^sb-.*auth-token/.test(k))) throw new Error(keys.join());
  });

  // ---- two accounts ---------------------------------------------------------------------
  await seedSpaces();
  const phones = [];
  await Promise.all([['one', ['office']], ['two', ['personal', 'agents']]].map(async ([who, mine]) => {
    const p = await open(390);
    phones.push(p);
    await signIn(p, who);
    await p.getByRole('button', { name: 'Menu', exact: true }).waitFor();
    await step(`${who}: only granted spaces, everywhere`, async () => {
      await p.getByRole('button', { name: 'Menu', exact: true }).click();
      const labels = (await p.getByRole('radio').allInnerTexts()).map((t) => t.trim().toLowerCase());
      if (labels.join() !== mine.join()) throw new Error(labels.join());
      await p.keyboard.press('Escape');
      for (const s of mine) {
        if (mine.length > 1) await space(p, s[0].toUpperCase() + s.slice(1));
        for (const screen of SCREENS) {
          await nav(p, screen);
          const text = await p.locator('body').innerText();
          for (const other of ['office', 'personal', 'agents'].filter((o) => !mine.includes(o))) {
            if (text.includes(`Secret of ${other}`)) throw new Error(`${other} on ${screen}`);
          }
          if (text.includes('People and access')) throw new Error('owner section shown');
          if (text.includes('Restore from backup')) throw new Error('restore offered to someone other than the owner');
        }
      }
    });
  }));
  await step('taking a space away closes it in an open session', async () => {
    const p = phones.find(Boolean);
    const two = phones[0] && (await phones[0].getByRole('button', { name: 'Menu', exact: true }).count()) ? phones : [p];
    await sql('delete from nudge_private.memberships where user_id = $1', [ACCOUNTS.one.id]);
    await sql("delete from nudge_private.memberships where user_id = $1 and workspace_id = 'agents'", [ACCOUNTS.two.id]);
    const texts = [];
    for (const q of two) {
      await q.evaluate(() => window.dispatchEvent(new Event('focus')));
      await q.waitForTimeout(1500);
      texts.push(await q.locator('body').innerText());
    }
    if (!texts.some((t) => t.includes('no spaces yet'))) throw new Error('account one still inside');
    if (texts.some((t) => t.includes('Secret of agents') || t.includes('Secret of office'))) throw new Error('data still shown');
  });
  await step('signing out removes everything from the page', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('heading', { name: 'Sign in to Nudge' }).waitFor();
    if ((await page.locator('body').innerText()).includes('Secret of')) throw new Error('tasks visible');
    if (await page.evaluate(() => Object.keys(localStorage).length)) throw new Error('storage not cleared');
  });

  } else if (part === 'controls') {
  // ---- the remaining desktop controls -----------------------------------------------------
  await sql("insert into nudge_tasks (workspace_id, id, title, task_date, week_start, priority, start_time) select 'office', gen_random_uuid(), t, current_date - o, date_trunc('week', current_date - o)::date, p, s from (values ('Ctl early', 0, 'low', '08:00'), ('Ctl urgent', 0, 'urgent', '15:00'), ('Ctl overdue', 2, 'medium', null), ('Ctl comment', 0, 'medium', null)) v(t, o, p, s)");
  const p = await open(1320, 900);
  await signIn(p, 'owner');
  await p.getByRole('navigation').waitFor();
  const main = p.getByRole('main');
  const dialog = p.getByRole('dialog');
  const row = async (where) => (await sql(`select * from nudge_tasks where ${where}`));
  const settle = () => p.waitForTimeout(450);
  const expectThat = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
  const details = async (title) => { await main.getByRole('button', { name: new RegExp(`^(Repeats )?${title}`) }).first().click(); await dialog.getByText('Task details').waitFor(); };

  await step('filter, sort and move to today', async () => {
    await nav(p, 'Daily Tasks');
    await p.getByRole('button', { name: 'Move to today' }).click();
    await settle();
    expectThat((await row("title = 'Ctl overdue' and task_date = current_date")).length === 1, 'not moved');
    const order = async () => (await main.innerText()).split('\n').filter((l) => /^Ctl (early|urgent)$/.test(l)).join();
    expectThat((await order()) === 'Ctl early,Ctl urgent', await order());
    await main.locator('select').selectOption('priority');
    await p.waitForTimeout(100);
    expectThat((await order()) === 'Ctl urgent,Ctl early', await order());
    await main.getByRole('button', { name: 'Completed', exact: true }).click();
    await main.getByText('No completed tasks.').waitFor();
    await main.getByRole('button', { name: 'All', exact: true }).click();
  });
  await step('duplicate, move to next day and delete', async () => {
    await details('Ctl early');
    await dialog.getByRole('button', { name: 'Duplicate' }).click();
    await dialog.getByRole('heading', { name: 'Ctl early (copy)' }).waitFor();
    await dialog.getByRole('button', { name: 'Move to next day' }).click();
    await settle();
    expectThat((await row("title = 'Ctl early (copy)' and task_date = current_date + 1")).length === 1, 'not moved');
    await details('Ctl early');
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await dialog.getByRole('button', { name: 'Delete task' }).click();
    await settle();
    expectThat((await row("title = 'Ctl early' and deleted_at is not null")).length === 1, 'not deleted');
  });
  await step('bulk move to another space', async () => {
    await main.getByRole('checkbox', { name: 'Select Ctl comment' }).click();
    await main.getByRole('button', { name: 'Move to Agents' }).click();
    await main.getByText('Moved 1 task to Agents.').waitFor();
    expectThat((await row("title = 'Ctl comment' and deleted_at is null and workspace_id = 'agents'")).length === 1, 'not in Agents');
  });
  await step('series: edit this and following, stop repeating, delete following', async () => {
    await details('Ctl urgent');
    await dialog.getByRole('button', { name: 'Make it repeat' }).click();
    await dialog.locator('select').first().selectOption('daily').catch(async () => { await dialog.getByRole('button', { name: /every day|daily/i }).first().click(); });
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await dialog.getByRole('button', { name: 'Stop repeating' }).waitFor();
    await p.keyboard.press('Escape');
    await nav(p, 'Calendar');
    await p.waitForTimeout(1500);
    const later = await row("title = 'Ctl urgent' and task_date > current_date and deleted_at is null");
    expectThat(later.length > 2, `${later.length} copies`);
    await nav(p, 'Daily Tasks');
    await details('Ctl urgent');
    await dialog.getByLabel('Task title').or(dialog.locator('input').first()).first().fill('Ctl renamed');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await dialog.getByRole('button', { name: 'This and following' }).click();
    await p.waitForTimeout(1500);
    expectThat((await row("title = 'Ctl urgent' and deleted_at is null")).length === 0, 'old titles left');
    await dialog.getByRole('button', { name: 'Stop repeating' }).click();
    await dialog.getByRole('button', { name: 'Stop repeating' }).last().click();
    await p.waitForTimeout(1500);
    const left = await row("title = 'Ctl renamed' and deleted_at is null");
    expectThat(left.length === 1, `${left.length} left after stopping`);
    await p.keyboard.press('Escape');
  });
  await step('reminders: snooze, reschedule, pause, resume, edit, delete, own type', async () => {
    await sql("insert into nudge_reminders (workspace_id, id, title, next_due_date) values ('office', gen_random_uuid(), 'Ctl reminder', current_date)");
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    await nav(p, 'Reminders');
    await main.getByText('Ctl reminder').waitFor();
    const menu = async (name) => { await p.getByRole('button', { name: 'More actions for Ctl reminder' }).click(); await p.getByRole('menuitem', { name }).first().click(); await settle(); };
    const now = async () => (await sql("select *, next_due_date::text due from nudge_reminders where title like 'Ctl%'"))[0];
    await menu(/hour|tomorrow|later/i);
    expectThat((await now()).snoozed_until, 'not snoozed');
    await menu('Reschedule…');
    await p.getByLabel('New date').fill('2027-02-03');
    await main.getByRole('button', { name: 'Save', exact: true }).click();
    await settle();
    expectThat((await now()).due === '2027-02-03', await now());
    await menu('Pause');
    expectThat((await now()).status === 'paused', 'not paused');
    if (!(await p.getByRole('button', { name: 'More actions for Ctl reminder' }).count())) await main.getByRole('button', { name: 'Paused' }).click();
    await menu('Resume');
    expectThat((await now()).status === 'active', 'not resumed');
    await menu('Edit…');
    await dialog.locator('input').first().fill('Ctl reminder edited');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'detached' });
    expectThat((await now()).title === 'Ctl reminder edited', await now());
    await p.getByRole('button', { name: 'More actions for Ctl reminder edited' }).click();
    await p.getByRole('menuitem', { name: 'Delete…' }).click();
    await main.getByRole('button', { name: 'Delete', exact: true }).click();
    await settle();
    expectThat((await now()).deleted_at, 'not deleted');
  });
  await step('settings: working days, formats, default duration', async () => {
    await nav(p, 'Settings');
    await p.getByRole('group', { name: 'Working days' }).getByRole('button').nth(5).click();
    await p.getByRole('radio', { name: '24-hour' }).click();
    await p.getByLabel('Default task duration, in minutes').fill('45');
    await p.waitForTimeout(600);
    const own = await sql("select key, value from nudge_settings where workspace_id = 'office'");
    const shared = await sql('select key, value from nudge_user_settings');
    expectThat(own.some((r) => r.key === 'workingDays' && r.value.includes('6')) && own.some((r) => r.value === '45'), own);
    expectThat(shared.some((r) => r.key === 'timeFormat' && r.value.includes('24')), shared);
  });
  await step('add an own reminder type', async () => {
    await nav(p, 'Reminders');
    await p.getByRole('button', { name: 'Add reminder' }).click();
    await dialog.getByRole('button', { name: /New type/ }).or(dialog.getByRole('radio', { name: /New type/ })).first().click();
    await dialog.getByLabel(/type/i).locator('visible=true').last().fill('Phone').catch(() => p.keyboard.type('Phone'));
    await p.keyboard.press('Enter');
    await settle();
    expectThat((await sql("select 1 from nudge_reminder_types where name = 'Phone'")).length === 1, 'no type');
    await p.keyboard.press('Escape');
  });
  await step('comments and dry run in Agents', async () => {
    await space(p, 'Agents');
    await nav(p, 'Daily Tasks');
    await details('Ctl comment');
    await dialog.getByText('work only in the Mac app').waitFor();
    await dialog.getByRole('textbox', { name: /comment/i }).fill('Synthetic comment');
    await dialog.getByRole('button', { name: /comment|post/i }).last().click();
    await dialog.getByText('Synthetic comment').waitFor();
    await dialog.getByRole('button', { name: /dry run/i }).first().click();
    for (let i = 0; i < 30 && !(await sql("select 1 from nudge_runs where status = 'ready_for_review'")).length; i++) await p.waitForTimeout(400);
    expectThat((await sql("select 1 from nudge_runs where status = 'ready_for_review'")).length === 1, 'dry run did not finish');
    await p.keyboard.press('Escape');
    await space(p, 'Office');
  });
  await step('restore replaces the space and keeps a safety copy', async () => {
    await nav(p, 'Settings');
    const saving = p.waitForEvent('download');
    await p.getByRole('button', { name: 'Back up (JSON)' }).click();
    const file = join(shots, 'backup.json');
    await (await saving).saveAs(file);
    await sql("update nudge_tasks set title = 'changed later' where title = 'Ctl renamed' and deleted_at is null");
    const chooser = p.waitForEvent('filechooser');
    await p.getByRole('button', { name: 'Restore from backup…' }).click();
    await (await chooser).setFiles(file);
    const safety = p.waitForEvent('download');
    await p.getByRole('button', { name: 'Replace and restore' }).click();
    expectThat((await safety).suggestedFilename().startsWith('Nudge before restore'), 'no safety copy');
    await p.getByText(/^Restored \d+ tasks/).waitFor();
    expectThat((await row("title = 'changed later'")).length === 0, 'not restored');
  });
  await p.screenshot({ path: join(shots, 'controls-last.png') });
  } else if (part === 'sync') {
  // ---- two signed-in devices; only the regular 15-second check brings changes over -----------
  const [computer, phone] = await Promise.all([open(1320, 900), open(390)]);
  await Promise.all([computer, phone].map(async (p) => {
    await signIn(p, 'owner');
    await p.getByRole(p === phone ? 'button' : 'radio', { name: p === phone ? 'Menu' : 'Personal', exact: true }).waitFor();
    await space(p, 'Personal');
    await nav(p, 'Daily Tasks');
  }));
  await step('a task added on the phone appears on the computer', async () => {
    await phone.getByRole('button', { name: 'Add task', exact: true }).first().click();
    await phone.getByRole('dialog').getByLabel('Title').fill('From the phone');
    await phone.getByRole('dialog').getByRole('button', { name: 'Add task', exact: true }).click();
    // The new task opens in its pop-up, as on the Mac; close it to see the list.
    await phone.getByText('Task details').waitFor();
    await phone.keyboard.press('Escape');
    await computer.getByRole('main').getByText('From the phone').first().waitFor({ timeout: 20_000 });
  });
  await step('completing it on the computer shows on the phone', async () => {
    await computer.getByRole('main').getByRole('button', { name: 'Complete From the phone' }).first().click();
    await phone.getByRole('main').getByRole('button', { name: 'Reopen From the phone' }).first().waitFor({ timeout: 20_000 });
  });
  } else {
  // ---- every screen at every width ----------------------------------------------------------
  await seedSpaces();
  await sql("insert into nudge_tasks (workspace_id, id, title, week_start, estimated_minutes) values ('office', gen_random_uuid(), 'Import alpha', date_trunc('week', current_date)::date, 480)");
  await sql("insert into nudge_tasks (workspace_id, id, title, task_date, week_start) values ('personal', gen_random_uuid(), 'Touch me', '2026-12-15', '2026-12-14')");
  await sql("insert into nudge_reminders (workspace_id, id, title, next_due_date, until_replied, repeat_kind) values ('office', gen_random_uuid(), 'A reminder with a rather long title to wrap', current_date, true, 'daily')");
  await sql("insert into nudge_leaves (workspace_id, id, start_date, end_date) values ('office', gen_random_uuid(), current_date + 5, current_date + 7)");
  await sql("insert into nudge_tasks (workspace_id, id, title, task_date, week_start, status, completed_at, estimated_minutes, actual_minutes) values ('office', gen_random_uuid(), 'Finished task with a long enough title', current_date, date_trunc('week', current_date)::date, 'completed', now(), 60, 45)");
  await Promise.all([1320, 768, 390, 320].map(async (width) => {
    const p = await open(width, width < 768 ? 844 : 900);
    await signIn(p, 'owner');
    await p.getByRole(width < 768 ? 'button' : 'navigation', width < 768 ? { name: 'Menu', exact: true } : {}).waitFor();
    for (const screen of SCREENS) {
      await step(`${width}: ${screen} fits`, async () => {
        await nav(p, screen);
        await p.waitForTimeout(500);
        if (screen === 'Quick Import') {
          await p.getByLabel('Text to import').fill('1. Import gamma with a longer name (8)\n2. Import alpha\n\nFollowups\n1. Something');
          await p.getByRole('button', { name: 'Preview' }).click();
          await p.getByRole('heading', { name: 'Preview' }).waitFor();
        }
        await p.screenshot({ path: join(shots, `${width}-${screen.replace(' ', '-')}.png`) });
        const wide = await fits(p);
        if (wide) throw new Error(wide);
      });
    }
    if (width === 390) await step('phone: hold and drag a task to another day', async () => {
      await space(p, 'Personal');
      await nav(p, 'Calendar');
      while (!(await p.getByRole('heading', { name: 'December 2026' }).count())) await p.getByRole('button', { name: 'Previous' }).click();
      const cell = async (d) => { const b = await p.getByRole('button', { name: new RegExp(`^Open .*\\b${d} December 2026`) }).boundingBox(); return { x: b.x + 12, y: b.y + 40 }; };
      const dot = await p.getByRole('button', { name: 'Touch me' }).boundingBox();
      const to = await cell(17);
      const cdp = await p.context().newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const from = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
      await touch('touchStart', from.x, from.y);
      await p.waitForTimeout(350);
      for (let i = 1; i <= 8; i++) await touch('touchMove', from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
      await p.waitForTimeout(100);
      await touch('touchEnd');
      await p.waitForTimeout(500);
      const [t] = await sql("select task_date::text d from nudge_tasks where title = 'Touch me'");
      if (t.d !== '2026-12-17') throw new Error(t.d);
      await space(p, 'Office');
    });
    await step(`${width}: calendar week, task details and add dialog fit`, async () => {
      await nav(p, 'Calendar');
      await p.getByRole('button', { name: 'Week', exact: true }).click();
      await p.waitForTimeout(400);
      await p.screenshot({ path: join(shots, `${width}-Calendar-week.png`) });
      const wide = await fits(p);
      if (wide) throw new Error(wide);
      await nav(p, 'Daily Tasks');
      await p.getByRole('main').getByRole('button', { name: /^Secret of office/ }).first().click();
      const d = p.getByRole('dialog');
      await d.getByText('Task details').waitFor();
      await p.waitForTimeout(400);
      await p.screenshot({ path: join(shots, `${width}-details.png`) });
      const box = await d.evaluate((e) => { const inner = [e, ...e.querySelectorAll('div')]; return inner.some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflowX !== 'visible'); });
      if (box) throw new Error('details scroll sideways');
    });
  }));
  }
  check('no page errors or blocked resources', problems.length === 0, [...new Set(problems)].join(' | ').slice(0, 800));
} finally {
  await browser.close();
  await stack.stop();
  site.close();
}
console.log(`${part}: ${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
