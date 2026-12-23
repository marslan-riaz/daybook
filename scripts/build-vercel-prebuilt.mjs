import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const portable = join(root, '.nudge-web-preview');
const output = join(portable, '.vercel', 'output');
const assets = /^assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2)$/;
const allowed = (file) => file === 'index.html' || file === 'favicon.png' || assets.test(file);

async function inventory(folder, base = folder) {
  const files = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) files.push(...await inventory(path, base));
    else if (entry.isFile() && allowed(relative(base, path).replaceAll('\\', '/'))) {
      files.push(relative(base, path));
    } else {
      throw new Error('Unexpected non-web file in the preview output.');
    }
  }
  return files;
}

try {
  await lstat(portable);
  throw new Error('Existing .nudge-web-preview was not changed. Move the previous artifact before preparing a new one.');
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const staging = await mkdtemp(join(root, '.nudge-stage-'));
try {
  const project = join(staging, 'project');
  const build = join(project, '.vercel', 'output');
  const staticDir = join(build, 'static');
  // An explicit Personal build validates the public config before producing any artifact.
  const result = spawnSync('npm', ['run', 'web:build', '--', '--outDir', staticDir], {
    cwd: root, stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Personal web build failed; no prebuilt deployment was prepared.');
  const files = await inventory(staticDir);
  if (!files.includes('index.html') || !files.some((name) => name.endsWith('.js'))) {
    throw new Error('Missing Personal web entry or JavaScript.');
  }
  const vercel = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));
  const headers = Object.fromEntries(vercel.headers[0].headers.map(({key, value}) => [key, value]));
  await mkdir(build, { recursive: true });
  const config = {
    version: 3,
    routes: [
      { src: '/.*', headers, continue: true },
      { src: '^/$', dest: '/index.html' },
    ],
  };
  await writeFile(join(build, 'config.json'), JSON.stringify(config, null, 2) + '\n');
  // Never merge with another project's Vercel link or an old output directory.
  await rename(project, portable);
  console.log(`Prepared ${files.length} verified static files in ${relative(root, output)}. No deployment was started.`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
