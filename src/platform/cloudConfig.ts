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

/**
 * Keeps Preview and Production on separate databases: what is wrong with this deployment's
 * Supabase project, or null. `vercelEnv` is set by Vercel; `productionRef` (NUDGE_PRODUCTION_REF)
 * is the production project's ref, set for every Vercel environment.
 */
export function projectProblem(url: string, vercelEnv: string | undefined, productionRef: string | undefined): string | null {
  if (!productionRef) return vercelEnv ? 'Set NUDGE_PRODUCTION_REF to the production Supabase project ref in every Vercel environment.' : null;
  const isProductionDb = new URL(url).hostname === `${productionRef}.supabase.co`;
  if (vercelEnv === 'production') return isProductionDb ? null : 'The Production deployment must use the production Supabase project.';
  return isProductionDb ? 'Only the Production deployment may use the production Supabase project.' : null;
}
