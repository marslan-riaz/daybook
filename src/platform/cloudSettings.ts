import { readPilotConfig } from './cloudConfig';

/** The Supabase project this build talks to, or null if it was built without (valid) cloud settings. */
export function cloudSettings(): { url: string; key: string } | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  // Only the isolated test build (scripts/cloud-test/native.mjs) may use a server on this Mac.
  if (import.meta.env.MODE === 'native-test' && url && key && /^http:\/\/127\.0\.0\.1:\d+$/.test(url)) return { url, key };
  return readPilotConfig(url, key);
}
