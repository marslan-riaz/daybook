import type { SupabaseClient } from '@supabase/supabase-js';
import App from '@/App';
import { useCloudSync } from './useCloudSync';

/**
 * The same app as on the Mac, on the hosted storage. Loaded only after `connectHosted`, because
 * the stores read the open workspace when they are first imported.
 */
export default function HostedApp({ client }: { client: SupabaseClient }) {
  useCloudSync(client);
  return <App />;
}
