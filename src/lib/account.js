// Changing your sign-in email or password, on either backend.
// Supabase does both through auth.updateUser. Neon Auth (Better Auth) has
// its own calls, and changing a password there needs the current one.
import { supabase, ON_NEON } from './supabase';

export const NEEDS_CURRENT_PASSWORD = ON_NEON;
// Better Auth's default minimum.
export const MIN_PASSWORD = ON_NEON ? 8 : 6;

const betterAuth = () => supabase.auth.getBetterAuthInstance();
const fail = (r, fallback) => { if (r?.error) throw new Error(r.error.message || fallback); };

/** Ask to move your sign-in to another email; a confirmation goes there. */
export async function changeEmail(next) {
  if (!ON_NEON) {
    const { error } = await supabase.auth.updateUser({ email: next });
    if (error) throw error;
    return;
  }
  const r = await betterAuth().changeEmail({ newEmail: next, callbackURL: `${window.location.origin}/settings` });
  fail(r, 'Could not change your email.');
}

/** Set a new password (current is only checked on Neon). */
export async function changePassword(next, current) {
  if (!ON_NEON) {
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) throw error;
    return;
  }
  const r = await betterAuth().changePassword({ newPassword: next, currentPassword: current, revokeOtherSessions: false });
  fail(r, 'Could not update your password.');
}

// ── Moving over from Supabase ──
// Passwords can't be copied to Neon Auth (it only stores what it hashed
// itself), so each person's moves the first time they sign in on Neon: the
// password is checked with Supabase, a Neon account is made with the same
// email and password, and /api/claim-account gives all their work the new
// account's ID.
const SB_URL = process.env.REACT_APP_SUPABASE_URL;
const SB_ANON = process.env.REACT_APP_SUPABASE_ANON_KEY;
const API = process.env.REACT_APP_API_BASE || '';
const NOT_FOUND = 'Invalid email or password';
export const CONFIRM_FIRST = 'Your new sign-in is made. Confirm it from the email sent to you, then sign in here again: your projects and tasks move over then.';

/** A Supabase sign-in for this email and password ({ access_token, user }), or null. */
async function oldSignIn(email, password) {
  if (!SB_URL || !SB_ANON) return null;
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: SB_ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function claim(neonToken, old) {
  const res = await fetch(`${API}/api/claim-account`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${neonToken}` },
    body: JSON.stringify({ supabaseToken: old.access_token }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not move your work over. Try signing in again.');
}

/**
 * Neon said no to this email and password. If Supabase knows them, make the
 * Neon account and move the work over, then they're signed in. Throws the
 * usual "Invalid email or password" if Supabase doesn't know them either.
 */
export async function moveFromSupabase(email, password, onMoving) {
  const old = ON_NEON && await oldSignIn(email, password);
  if (!old?.access_token) throw new Error(NOT_FOUND);
  let displayName = '';
  try {
    const rows = await fetch(`${SB_URL}/rest/v1/profiles?id=eq.${old.user.id}&select=first_name,last_name`, {
      headers: { apikey: SB_ANON, Authorization: `Bearer ${old.access_token}` },
    }).then(r => r.json());
    displayName = [rows?.[0]?.first_name, rows?.[0]?.last_name].filter(Boolean).join(' ');
  } catch { /* the name is only a nicety */ }
  const made = await supabase.auth.signUp({ email, password, options: { data: { displayName: displayName || email.split('@')[0] } } });
  if (made.error) {
    // A Neon account with this email already exists, with another password.
    if (/exist/i.test(made.error.message || '')) throw new Error(NOT_FOUND);
    if (/password/i.test(made.error.message || '')) throw new Error(`Your password is too short for the new sign-in (at least ${MIN_PASSWORD} characters). Use "Forgot password" to set a new one.`);
    throw made.error;
  }
  let session = made.data?.session;
  if (!session) session = (await supabase.auth.signInWithPassword({ email, password })).data?.session;
  if (!session) throw new Error(CONFIRM_FIRST);
  onMoving?.();
  await claim(session.access_token, old);
}

/**
 * Signed in on Neon but your old work never came over (the move was cut
 * short)? If Supabase knows the same email and password, move it now.
 */
export async function finishMove(email, password, neonToken, userId, onMoving) {
  if (!ON_NEON) return;
  const { data } = await supabase.from('profiles').select('id').eq('id', userId).maybeSingle();
  if (data) return;
  const old = await oldSignIn(email, password);
  if (!old?.access_token) return;
  onMoving?.();
  await claim(neonToken, old);
}
