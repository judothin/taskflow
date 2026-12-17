// ============================================================
// Is this a real Neon Auth sign-in token? Checked against Neon Auth's
// public keys (NEON_AUTH_URL/.well-known/jwks.json, cached an hour), with
// its signature and expiry. Shared by the API functions.
// ============================================================
import crypto from 'node:crypto';

export const neonAuthUrl = () => (process.env.NEON_AUTH_URL || process.env.REACT_APP_NEON_AUTH_URL || '').replace(/\/$/, '');

let cache = { at: 0, keys: [] };
async function keyFor(kid, fresh = false) {
  const base = neonAuthUrl();
  if (!base) return null;
  if (fresh || Date.now() - cache.at > 3600e3) {
    try {
      const res = await fetch(`${base}/.well-known/jwks.json`);
      if (res.ok) cache = { at: Date.now(), keys: (await res.json()).keys || [] };
    } catch { /* keep what we had */ }
  }
  return cache.keys.find(k => !kid || k.kid === kid) || null;
}

/**
 * The token's claims ({ sub, … }) if it's a valid Neon Auth token, false if
 * it claims to be one but isn't valid, null if it isn't one at all (so a
 * caller can try Supabase instead).
 */
export async function neonClaims(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !neonAuthUrl()) return null;
  let head;
  try { head = JSON.parse(Buffer.from(parts[0], 'base64url').toString()); } catch { return null; }
  if (!['EdDSA', 'ES256', 'RS256'].includes(head.alg)) return null;
  const jwk = (await keyFor(head.kid)) || (await keyFor(head.kid, true));
  if (!jwk) return head.alg === 'EdDSA' ? false : null;
  try {
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const data = Buffer.from(`${parts[0]}.${parts[1]}`);
    const sig = Buffer.from(parts[2], 'base64url');
    const ok = head.alg === 'EdDSA' ? crypto.verify(null, data, key, sig)
      : crypto.verify('sha256', data, head.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key, sig);
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    return ok && claims.sub && (!claims.exp || claims.exp * 1000 > Date.now()) ? claims : false;
  } catch { return false; }
}

/** The Supabase user ({ id, email, … }) for a Supabase access token, or null. */
export async function supabaseUser(token) {
  const url = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.REACT_APP_SUPABASE_ANON_KEY;
  if (!url || !anon || !token) return null;
  try {
    const res = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
