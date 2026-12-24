import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { projectProblem, readPilotConfig } from './src/platform/cloudConfig';

// Port 1420 is what src-tauri/tauri.conf.json points the existing desktop window at.
export default defineConfig(({ command, mode }) => {
  const personal = command === 'build' && mode === 'personal-cloud';
  if (personal) {
    const defaults = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_');
    const config = readPilotConfig(
      process.env.VITE_SUPABASE_URL ?? defaults.VITE_SUPABASE_URL,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? defaults.VITE_SUPABASE_PUBLISHABLE_KEY,
    );
    if (!config) {
      throw new Error('Personal web build requires a valid Supabase project URL and a publishable key. Do not pass a service-role key.');
    }
    const problem = projectProblem(config.url, process.env.VERCEL_ENV, process.env.NUDGE_PRODUCTION_REF);
    if (problem) throw new Error(problem);
  }

  return {
    plugins: [
      personal && {
        name: 'nudge-static-personal-entry',
        transformIndexHtml: {
          order: 'pre',
          handler(html: string) {
            const entry = 'src="/src/main.tsx"';
            if (!html.includes(entry)) throw new Error('Cannot locate the standard Nudge HTML entry.');
            return html.replace(entry, 'src="/src/personal-entry.tsx"');
          },
        },
      },
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      watch: { ignored: ['**/src-tauri/**'] },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'scripts/migration/*.test.mjs'],
    },
  };
});
