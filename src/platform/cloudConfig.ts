/** Parse only public Supabase settings. Never pass a service role key to a web build. */
export function readPilotConfig(url: string | undefined, key: string | undefined) {
  if (!url || !key || !/^sb_publishable_[\w-]+$/.test(key)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(parsed.hostname)
      || parsed.username || parsed.password || parsed.port || parsed.pathname !== '/'
      || parsed.search || parsed.hash) return null;
    return { url: parsed.origin, key };
  } catch {
    return null;
  }
}
