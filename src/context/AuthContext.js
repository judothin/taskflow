import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { supabase, ON_NEON } from '../lib/supabase';
import { moveFromSupabase, finishMove, CONFIRM_FIRST } from '../lib/account';
import { clearInstant } from '../lib/instant';
import { setSubtaskActor } from '../lib/subtasks';

const AuthContext = createContext({});

// Who was signed in last time, so the app opens straight away, before the
// server has answered; the session check runs behind and signs you out
// if it has really ended. Cleared on sign-out. (The session itself is the
// auth client's, already kept on this device; this is only the name.)
const LAST = 'tf-last-user';
function lastUser() {
  try {
    const v = JSON.parse(localStorage.getItem(LAST) || 'null');
    return v?.user?.id ? v : null;
  } catch { return null; }
}
const forgetLastUser = () => { try { localStorage.removeItem(LAST); } catch { /* storage off */ } };

export const AuthProvider = ({ children }) => {
  const [last] = useState(lastUser);
  const [user, setUser] = useState(last?.user ?? null);
  const [profile, setProfile] = useState(last?.profile ?? null);
  const [loading, setLoading] = useState(!last);
  // While a first sign-in on Neon moves someone's work over, the app waits:
  // it would otherwise start on an empty new account.
  const moving = useRef(false);
  const userRef = useRef(null);
  userRef.current = user;

  // Keep the last signed-in person for the next launch.
  useEffect(() => {
    if (loading) return;
    if (!user) { forgetLastUser(); return; }
    // (Just after switching accounts the old profile is still showing: not saved with the new person.)
    const own = profile && profile.id === user.id ? profile : null;
    try { localStorage.setItem(LAST, JSON.stringify({ user, profile: own })); } catch { /* storage full */ }
  }, [user, profile, loading]);

  useEffect(() => {
    if (last) setSubtaskActor(last.user.id);
    supabase.auth.getSession().then(({ data: { session } }) => {
      const next = session?.user ?? null;
      setSubtaskActor(next?.id);
      // Same person as the remembered one: keep that object unless it
      // really changed, so nothing redraws for nothing.
      const cur = userRef.current;
      if (!(next && cur && next.id === cur.id && JSON.stringify(next) === JSON.stringify(cur))) setUser(next);
      if (next) fetchProfile(next.id);
      else { setProfile(null); setLoading(false); }
    }).catch(() => setLoading(false)); // never leave the app on a spinner (offline keeps the remembered person)

    // Sessions are re-checked when you come back to the tab (and another
    // Kordelo tab passes its refresh along). Most of those say nothing new:
    // keep the same user object then, so the app doesn't redraw everything
    // that depends on it (a flash). And a check that briefly comes back empty
    // (the network waking up) isn't a sign-out unless it really is one.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (moving.current) return;
      const next = session?.user ?? null;
      const cur = userRef.current;
      if (!next && cur && event !== 'SIGNED_OUT') {
        const { data } = await supabase.auth.getSession().catch(() => ({ data: null }));
        if (data?.session?.user?.id === cur.id) return;
      }
      if (next && cur && next.id === cur.id && JSON.stringify(next) === JSON.stringify(cur)) return;
      setSubtaskActor(next?.id);
      setUser(next);
      if (next) { if (next.id !== cur?.id || event === 'USER_UPDATED') fetchProfile(next.id); }
      else { setProfile(null); setLoading(false); }
    });

    return () => subscription.unsubscribe();
  }, []);

  const fetchProfile = async (userId) => {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();
      setProfile(data);
    } catch {
      // The app works without the profile row; don't hang on it.
    } finally {
      setLoading(false);
    }
  };

  const refreshProfile = async () => {
    if (user) await fetchProfile(user.id);
  };

  const signUp = async (email, password, firstName, lastName, color) => {
    // displayName becomes the account's name on Neon Auth (Supabase ignores it).
    const { data, error } = await supabase.auth.signUp({
      email, password, options: { data: { displayName: [firstName, lastName].filter(Boolean).join(' ') } },
    });
    if (error) throw error;
    if (data.user) {
      const { error: profileError } = await supabase.from('profiles').insert({
        id: data.user.id,
        email,
        first_name: firstName,
        last_name: lastName,
        color: color || '#6366f1',
      });
      if (profileError) throw profileError;

      // Seed leveling state with one pending pet unlock, so the first
      // pet-spin (/pet-reveal) has something to claim if they opt in.
      // gamification_choice_made: false routes them through
      // /choose-gamification first (see App.js's RequireGamificationChoice)
      // — RequirePet won't even look at pending_pet_unlocks until after
      // that choice is made.
      await supabase.from('user_levels').insert({
        user_id: data.user.id, level: 1, xp: 0, pending_pet_unlocks: 1,
        gamification_choice_made: false,
      });
    }
    return data;
  };

  // onMoving: called if this sign-in is moving someone's work over from
  // Supabase, which takes a few seconds.
  const signIn = async (email, password, onMoving) => {
    if (!ON_NEON) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    }
    // (Not setLoading: that hides the sign-in page, and any error with it.)
    moving.current = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      // Made already but its email not confirmed yet: nothing to move until it is.
      if (error && /verif|confirm/i.test(error.message || '')) throw new Error(CONFIRM_FIRST);
      if (error) await moveFromSupabase(email, password, onMoving);
      else await finishMove(email, password, data.session?.access_token, data.user?.id, onMoving);
    } catch (e) {
      // Don't leave a half-moved sign-in behind.
      await supabase.auth.signOut().catch(() => {});
      throw e;
    } finally {
      moving.current = false;
      const { data: { session } } = await supabase.auth.getSession();
      setSubtaskActor(session?.user?.id);
      setUser(session?.user ?? null);
      if (session?.user) await fetchProfile(session.user.id);
      else { setProfile(null); setLoading(false); }
    }
    return {};
  };

  const signOut = async () => {
    clearInstant();
    forgetLastUser();
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ user, profile, loading, signUp, signIn, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
