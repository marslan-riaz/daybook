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
    execFileSync('curl', ['-fsSL', '-m', '120', '-o', archive, `https://github.com/PostgREST/postgrest/releases/download/${POSTGREST}/${name}`]);
    const sum = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (sum !== target[1]) throw new Error('The PostgREST download does not match its pinned checksum.');
    execFileSync('tar', ['xJf', archive, '-C', cache]);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await setup();
