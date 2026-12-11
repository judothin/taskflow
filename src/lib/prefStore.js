// ============================================================
// A per-person setting kept in one jsonb column of user_preferences, with
// localStorage as an instant cache (and the only store until the column
// exists). Read with the hook; it re-renders when the value changes.
//
//   const store = makePrefStore('section_order');
//   const value = store.useValue(uid);     // {} until loaded
//   store.set(uid, next);                  // saves (debounced)
// ============================================================
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { saveUserPrefsDebounced } from './userPrefs';
import { recordUndo } from './undo';

export function makePrefStore(column) {
  const event = `tf-pref:${column}`;
  const cacheKey = (uid) => `tf-pref:${column}:${uid}`;
  let owner = null;
  let value = {};
  let fetched = null;

  const readCache = (uid) => {
    try { return JSON.parse(localStorage.getItem(cacheKey(uid))) || {}; } catch { return {}; }
  };
  const announce = () => window.dispatchEvent(new CustomEvent(event));
  const writeCache = (uid) => { try { localStorage.setItem(cacheKey(uid), JSON.stringify(value)); } catch { /* full */ } };

  // The cached value, at once (in render), so a first paint already has it.
  const prime = (uid) => { owner = uid; value = readCache(uid); };

  async function load(uid) {
    if (fetched === uid) return;
    fetched = uid;
    if (owner !== uid) { prime(uid); announce(); }
    // Its own query, so a missing column never breaks the other preferences.
    const { data, error } = await supabase.from('user_preferences').select(column).eq('id', uid).maybeSingle();
    const got = data?.[column];
    if (error || owner !== uid || !got || typeof got !== 'object') return;
    value = got;
    writeCache(uid);
    announce();
  }

  function useValue(uid) {
    const [, setTick] = useState(0);
    if (uid && owner !== uid) prime(uid);
    useEffect(() => {
      if (uid) load(uid);
      const on = () => setTick(n => n + 1);
      window.addEventListener(event, on);
      return () => window.removeEventListener(event, on);
    }, [uid]);
    return uid && owner === uid ? value : {};
  }

  function set(uid, next) {
    if (!uid) return;
    // Ctrl+Z puts the previous value back (lib/undo; only for things you did).
    const prev = owner === uid ? value : readCache(uid);
    if (prev !== next) recordUndo(() => set(uid, prev));
    owner = uid;
    value = next;
    writeCache(uid);
    announce();
    saveUserPrefsDebounced(uid, { [column]: value });
  }

  /** The current value without subscribing ({} if not loaded). */
  const peek = (uid) => (uid && owner === uid ? value : (uid ? readCache(uid) : {}));

  return { useValue, set, peek };
}
