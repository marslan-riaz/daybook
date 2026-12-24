// A throwaway local stand-in for a Supabase project: real Postgres with this repo's migrations,
// real PostgREST in front of it, and a small gateway that plays Supabase Auth. Synthetic accounts only.
import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { join } from 'node:path';
import { cache, native, postgrest, root, setup, tools } from './setup.mjs';

const SECRET = 'synthetic-secret-for-local-tests-only-0123456789';
const b64 = (v) => Buffer.from(v).toString('base64url');
const jwt = (claims) => {
  const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}`;
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
};
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

export const ACCOUNTS = {
  owner: { id: 'a1111111-1111-4111-8111-111111111111', email: 'owner@example.test' },
  one: { id: 'b2222222-2222-4222-8222-222222222222', email: 'one@example.test' },
  two: { id: 'c3333333-3333-4333-8333-333333333333', email: 'two@example.test' },
  worker: { id: 'e5555555-5555-4555-8555-555555555555', email: 'worker@example.test' },
  stranger: { id: 'd4444444-4444-4444-8444-444444444444', email: 'stranger@example.test' },
};
export const PASSWORD = 'synthetic';

/** `pilotOnly` stops where the pilot release is: its migration applied, no owner named. */
export async function startStack({ pilotOnly = false, port = 0 } = {}) {
  await setup();
  const dir = join(cache, `run-${process.pid}-${randomUUID().slice(0, 8)}`);
  mkdirSync(dir, { recursive: true });
  const data = join(dir, 'data');
  const env = { ...process.env, DYLD_LIBRARY_PATH: join(native, 'lib'), LD_LIBRARY_PATH: join(native, 'lib'), LC_ALL: 'C', TZ: 'UTC' };
  execFileSync(join(native, 'bin/initdb'), ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-sync'], { env, stdio: 'pipe' });
  const [pgPort, restPort] = [await freePort(), await freePort()];
  let log = '';
  const children = [];
  const run = (bin, args) => {
    const child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log = (log + d).slice(-20000)));
    children.push(child);
  };
  // Never leave servers behind, however the run ends.
  const kill = () => { for (const c of children) if (c.exitCode === null) c.kill('SIGINT'); };
  process.once('exit', kill);

  const { Pool } = createRequire(join(cache, 'package.json'))('pg');
  run(join(native, 'bin/postgres'), ['-D', data, '-h', '127.0.0.1', '-p', String(pgPort), '-k', '', '-c', 'fsync=off']);
  const db = new Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', database: 'postgres' });
  db.on('error', () => {});
  const until = async (what, probe) => {
    for (let i = 0; i < 100; i++) {
      if (await probe().catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`${what} did not start.\n${log}`);
  };
  await until('Postgres', () => db.query('select 1').then(() => true));
  await db.query(readFileSync(join(root, 'scripts/cloud-test/bootstrap.sql'), 'utf8'));
  const migrations = join(root, 'supabase/migrations');
  const files = readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort();
  const apply = async (file) => {
    await db.query(readFileSync(join(migrations, file), 'utf8')).catch((e) => { throw new Error(`${file}: ${e.message} (at ${e.position})`); });
  };
  for (const file of pilotOnly ? files.slice(0, 1) : files) await apply(file);
  for (const { id, email } of Object.values(ACCOUNTS)) await db.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
  if (!pilotOnly) await db.query('insert into nudge_private.app_owner (user_id) values ($1)', [ACCOUNTS.owner.id]);

  const conf = join(dir, 'postgrest.conf');
  writeFileSync(conf, `db-uri = "postgres://authenticator:test@127.0.0.1:${pgPort}/postgres"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\ndb-max-rows = 1000\nserver-host = "127.0.0.1"\nserver-port = ${restPort}\n`);
  run(postgrest, [conf]);
  await until('PostgREST', () => fetch(`http://127.0.0.1:${restPort}/`).then((r) => r.status < 500));

  /** Tests set these to slow down or break chosen requests. Return a promise to delay, 'drop' / 'drop-reply', or a function that holds the finished reply. */
  const control = { hook: null, requests: [] };
  const session = (user) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return {
      access_token: jwt({ sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email, exp }),
      token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: user.id,
      user: { ...user, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
    };
  };
  const gateway = http.createServer(async (req, res) => {
    const chunks = [];
    // Cut off when an app is stopped or its page reloads.
    try { for await (const c of req) chunks.push(c); } catch { return; }
    const body = Buffer.concat(chunks);
    const cors = {
      'access-control-allow-origin': '*', 'access-control-allow-methods': '*',
      'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*', 'access-control-expose-headers': '*',
    };
    const send = (status, value) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(value === undefined ? '' : JSON.stringify(value)); };
    try {
      if (req.method === 'OPTIONS') return send(204);
      const url = new URL(req.url, 'http://x');
      if (control.authDown && url.pathname.startsWith('/auth/')) return req.socket.destroy();
      if (url.pathname === '/auth/v1/token') {
        const input = JSON.parse(body);
        const user = Object.values(ACCOUNTS).find((a) => url.searchParams.get('grant_type') === 'refresh_token' ? a.id === input.refresh_token : a.email === input.email && input.password === PASSWORD);
        return user ? send(200, session(user)) : send(400, { code: 'invalid_credentials', message: 'Invalid login credentials' });
      }
      if (url.pathname === '/auth/v1/logout') return send(204);
      if (!url.pathname.startsWith('/rest/v1/')) return send(404, {});
      const info = { method: req.method, path: url.pathname.slice(9), search: decodeURIComponent(url.search), body: body.toString(), origin: req.headers.origin ?? '', signedIn: /^Bearer .+\..+\..+$/.test(req.headers.authorization ?? '') };
      control.requests.push(info);
      const action = await control.hook?.(info);
      if (action === 'drop') return req.socket.destroy();
      const headers = { ...req.headers };
      // Supabase swaps the publishable key for the signed-out role.
      if (!info.signedIn) delete headers.authorization;
      for (const h of ['host', 'connection', 'content-length', 'accept-encoding']) delete headers[h];
      const reply = await fetch(`http://127.0.0.1:${restPort}/${info.path}${url.search}`, { method: req.method, headers, body: body.length ? body : undefined });
      const out = Buffer.from(await reply.arrayBuffer());
      if (action === 'drop-reply') return req.socket.destroy();
      if (typeof action === 'function') await action();
      const pass = {};
      for (const h of ['content-type', 'content-range']) if (reply.headers.get(h)) pass[h] = reply.headers.get(h);
      res.writeHead(reply.status, { ...cors, ...pass });
      res.end(out);
    } catch (error) {
      send(500, { message: String(error) });
    }
  });
  await new Promise((r) => gateway.listen(port, '127.0.0.1', r));

  return {
    url: `http://127.0.0.1:${gateway.address().port}`, key: 'sb_publishable_synthetic', db, control,
    log: () => log,
    /** The migrations after the pilot's, then what Supabase does by itself: tell the API about them. */
    async upgrade() {
      for (const file of files.slice(1)) await apply(file);
      await db.query("notify pgrst, 'reload schema'");
      await until('The new API', () => fetch(`http://127.0.0.1:${restPort}/rpc/nudge_sync`, { method: 'POST' }).then((r) => r.status === 401));
    },
    /** pg_dump, pg_restore or psql of the same version, against this server. */
    tool: (name, args) => execFileSync(join(tools, 'bin', name), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', ...args], { encoding: 'utf8', stdio: 'pipe' }),
    dir,
    connect: (database) => new Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', database }),
    async stop() {
      gateway.closeAllConnections();
      gateway.close();
      const exits = children.map((c) => (c.exitCode === null ? new Promise((r) => c.once('exit', r)) : null));
      await db.end().catch(() => {});
      kill();
      await Promise.all(exits);
      process.removeListener('exit', kill);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
