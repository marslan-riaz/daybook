// Puts a real Postgres and a real PostgREST (what Supabase runs) in node_modules/.cache for the
// hosted tests. Pinned versions; nothing is installed outside the repo or added to package.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const POSTGRES = '17.12.0-beta.19';
const PG_CLIENT = '8';
const POSTGREST = 'v16.8';
// The same Postgres version with pg_dump and pg_restore, for the upgrade and recovery test.
const TOOLS = {
  'darwin-arm64': ['aarch64-apple-darwin', '2f752033b208f9a6a12ef64a9ee23bf19149cff160841980db1e221bf7d24809'],
  'darwin-x64': ['x86_64-apple-darwin', '34ba0eca0f15776b4ab9a07b2decc6fb0b1910a57870ad7d7dacb7399b43c9bd'],
  'linux-x64': ['x86_64-unknown-linux-gnu', 'af316b6e42266ec0a153bdc9194e0b1b5f12c9ce4f0b13d9a96dfca77d9aaecc'],
  'linux-arm64': ['aarch64-unknown-linux-gnu', '9b3ca376cbdecb297711f9b09bfe834ae0f7c231042de58b7cb4bb2c0a526301'],
};
const TARGETS = {
  'darwin-arm64': ['macos-aarch64', '44d414776e6f3f2ee0082557e7bfbc63fbebe258431a6de6a71d4d010033bcad'],
  'darwin-x64': ['macos-x86-64', '0fbb5c8aa4f39a531be85774ef29eaafa1b21c600f2262e234ffbfdb4b36a1e0'],
  'linux-x64': ['linux-static-x86-64', 'b71a3d14938c9539d04080d14ecfb21bf2ee010feb8f20261abd38eabcaf2fac'],
  'linux-arm64': ['linux-static-aarch64', '1503b44f19e306e1419360db2c3ad2cf114f4b5bab64b269b87ed1e9b7ee3d38'],
};

export const root = fileURLToPath(new URL('../..', import.meta.url));
export const cache = join(root, 'node_modules/.cache/pg');
const platform = `${process.platform}-${process.arch}`;
export const native = join(cache, 'node_modules/@embedded-postgres', platform, 'native');
export const postgrest = join(cache, 'postgrest');
export const tools = join(cache, 'pg-tools');

function download(archive, url, sha256) {
  if (!existsSync(archive)) execFileSync('curl', ['-fsSL', '-m', '300', '-o', archive, url]);
  const sum = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (sum !== sha256) throw new Error(`${archive} does not match its pinned checksum.`);
}

export async function setup() {
  const target = TARGETS[platform];
  if (!target) throw new Error(`No test database build for ${platform}.`);
  mkdirSync(cache, { recursive: true });
  if (!existsSync(native) || !existsSync(join(cache, 'node_modules/pg'))) {
    writeFileSync(join(cache, 'package.json'), '{"private":true}\n');
    execFileSync('npm', ['i', '--no-audit', '--no-fund', '--ignore-scripts', `@embedded-postgres/${platform}@${POSTGRES}`, `pg@${PG_CLIENT}`], { cwd: cache, stdio: 'inherit' });
  }
  if (!existsSync(postgrest)) {
    const name = `postgrest-${POSTGREST}-${target[0]}.tar.xz`;
    const archive = join(cache, name);
    download(archive, `https://github.com/PostgREST/postgrest/releases/download/${POSTGREST}/${name}`, target[1]);
    execFileSync('tar', ['xJf', archive, '-C', cache]);
  }
  if (!existsSync(join(tools, 'bin/pg_dump'))) {
    const [name, sum] = TOOLS[platform];
    const file = `postgresql-17.12.0-${name}.tar.gz`;
    download(join(cache, file), `https://github.com/theseus-rs/postgresql-binaries/releases/download/17.12.0/${file}`, sum);
    mkdirSync(tools, { recursive: true });
    execFileSync('tar', ['xzf', join(cache, file), '-C', tools, '--strip-components', '1']);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await setup();
