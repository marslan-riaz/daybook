import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

// Hosted storage against a real local Postgres and PostgREST (scripts/cloud-test). `npm run test:cloud`.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['scripts/cloud-test/*.test.ts'],
    env: { VITE_NUDGE_WEB_MODE: 'personal' },
    hookTimeout: 60_000,
    testTimeout: 10_000,
  },
});
