// ============================================================
// Move someone's work from their Supabase account to their new Neon one.
//
// Called by the app the first time someone signs in on Neon with their old
// Supabase password (see src/lib/account.js): the app has just checked that
// password with Supabase and made the Neon account with the same email and
// password. Here every place that holds their old ID gets their new one
// (api/_lib/swapIds.mjs), so all their projects, tasks and the rest are
// theirs again.
//
//     POST /api/claim-account   { supabaseToken }
//     Authorization: Bearer <Neon Auth token>
//
// Both sign-ins are checked, and they must be the same email, so only the
// person who knows the Supabase password AND owns the Neon account can move
// that work. Needs NEON_DATABASE_URL (the database owner's connection
// string) and NEON_AUTH_URL, plus the Supabase URL and anon key the app
// already has, in Vercel.
// ============================================================
import pg from 'pg';
import { neonClaims, supabaseUser } from './_lib/neonAuth.mjs';
import { swapIds } from './_lib/swapIds.mjs';

export const config = { maxDuration: 60 };

const lower = (s) => String(s || '').trim().toLowerCase();

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method not allowed' }); return; }
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const claims = await neonClaims(token);
  if (!claims) { res.status(401).json({ error: 'Sign in on Neon first.' }); return; }
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const old = await supabaseUser(body.supabaseToken);
  if (!old?.id) { res.status(401).json({ error: 'Your old sign-in could not be checked.' }); return; }
  if (!process.env.NEON_DATABASE_URL) { res.status(503).json({ error: 'Moving accounts isn\'t set up yet: add NEON_DATABASE_URL in Vercel.' }); return; }

  const u = new URL(process.env.NEON_DATABASE_URL);
  u.searchParams.delete('sslmode'); u.searchParams.delete('channel_binding');
  const client = new pg.Client({ connectionString: u.toString(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('begin');
    // One move at a time: each lifts the links between tables for a moment.
    await client.query("select pg_advisory_xact_lock(hashtext('claim-account'))");
    const { rows: [now] } = await client.query('select id::text as id, lower(email) as email from neon_auth."user" where id = $1', [claims.sub]);
    if (!now) { await client.query('rollback'); res.status(409).json({ error: 'No Neon account for this sign-in.' }); return; }
    const { rows: [was] } = await client.query('select id::text as id, lower(email) as email from supabase_auth.users where id = $1', [old.id]);
    if (!was) {
      // Already moved (or never copied over): nothing to do.
      await client.query('rollback');
      res.status(200).json({ claimed: false, reason: 'nothing to move' });
      return;
    }
    if (now.email !== lower(old.email) || was.email !== lower(old.email)) {
      await client.query('rollback');
      res.status(403).json({ error: 'The two accounts have different emails.' });
      return;
    }
    const r = await swapIds(client, [{ from: was.id, to: now.id }]);
    await client.query('commit');
    res.status(200).json({ claimed: true, changed: r.changed });
  } catch (e) {
    await client.query('rollback').catch(() => {});
    res.status(500).json({ error: `Could not move your work: ${e.message}` });
  } finally {
    await client.end().catch(() => {});
  }
}
