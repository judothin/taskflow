import { createClient } from '@supabase/supabase-js';
import { createClient as createNeonClient } from '@neon/neon-js/supabase';
import { withUndo } from './undo';
import { liveChannel } from './neonLive';

// Which backend the app talks to. Supabase unless REACT_APP_BACKEND=neon,
// which uses Neon's Data API with Neon Auth (Managed Better Auth) through
// its Supabase-compatible client, so .from(), .rpc() and supabase.auth.*
// keep working as they are.
export const BACKEND = process.env.REACT_APP_BACKEND === 'neon' ? 'neon' : 'supabase';
export const ON_NEON = BACKEND === 'neon';
// The check below is spelled out (not ON_NEON) so the build can see it's
// fixed: a Neon build then leaves Supabase's own client (live updates,
// file storage: ~75 KB) out of the download, and a Supabase build Neon's.

const supabaseUrl = process.env.REACT_APP_SUPABASE_URL;
const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
// On the deployed site, sign-in goes through this site's own /neon-auth
// (vercel.json forwards it to Neon Auth), so the session cookie belongs to
// this site. Straight to Neon, it's a third-party cookie, which phones'
// home-screen apps and some browsers block: the password is right but the
// sign-in can't stick. Local development talks to Neon directly.
const deployed = process.env.NODE_ENV === 'production'
  && typeof window !== 'undefined'
  && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)
  && process.env.REACT_APP_NEON_AUTH_DIRECT !== '1';
const neonAuthUrl = deployed ? `${window.location.origin}/neon-auth` : process.env.REACT_APP_NEON_AUTH_URL;
const neonDataUrl = process.env.REACT_APP_NEON_DATA_API_URL;

if (ON_NEON ? !neonAuthUrl || !neonDataUrl : !supabaseUrl || !supabaseAnonKey) {
  console.warn(ON_NEON
    ? 'Missing REACT_APP_NEON_AUTH_URL or REACT_APP_NEON_DATA_API_URL. Check your .env file.'
    : 'Missing Supabase environment variables. Check your .env file.');
}

function neonClient() {
  const client = createNeonClient({
    auth: { url: neonAuthUrl || 'https://placeholder.invalid' },
    dataApi: { url: neonDataUrl || 'https://placeholder.invalid' },
  });
  // Live updates: polled from a change log (lib/neonLive), not Supabase Realtime.
  const channels = new Set();
  client.channel = (name, opts) => { const ch = liveChannel(client, name, opts); channels.add(ch); return ch; };
  client.removeChannel = (ch) => { channels.delete(ch); return ch?.unsubscribe?.() || Promise.resolve('ok'); };
  client.removeAllChannels = () => Promise.all([...channels].map(ch => client.removeChannel(ch)));
  client.getChannels = () => [...channels];
  // Files live on the file server (REACT_APP_FILES_URL); nothing goes to a bucket.
  const noBucket = () => { throw new Error('File storage needs REACT_APP_FILES_URL on Neon.'); };
  client.storage = { from: () => ({ upload: noBucket, remove: noBucket, getPublicUrl: noBucket }) };
  return client;
}

// Spelled out rather than left to defaults: staying signed in across launches
// of the home-screen app depends on every one of these. The storage key is
// left at Supabase's default — changing it would sign everyone out once.
// withUndo: Ctrl+Z on any page reverses your last action (lib/undo).
export const supabase = withUndo(process.env.REACT_APP_BACKEND === 'neon' ? neonClient() : createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: typeof window !== 'undefined' ? window.localStorage : undefined,
    },
  }
));

// Ask the browser not to evict this origin's storage (where the session
// lives) under storage pressure. Installed apps are usually granted this
// silently; a refusal just leaves the default behaviour.
if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
  navigator.storage.persisted()
    .then((already) => (already ? null : navigator.storage.persist()))
    .catch(() => {});
}
