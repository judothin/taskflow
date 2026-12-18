import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from './AuthContext';
import { useTheme, normalizeMode } from './ThemeContext';
import { supabase } from '../lib/supabase';
import { uploadFile, removeFiles, fileRefOf } from '../lib/files';
import {
  applyThemeColors, clearThemeColors, loadThemeCache, saveThemeCache,
  cacheBackgroundImage, clearBgCache,
} from '../lib/themeColors';
import { fetchUserPrefs, saveUserPrefs, saveUserPrefsDebounced } from '../lib/userPrefs';
import { THEME_KEYS, STYLE_KEYS, THEME_PRESETS, DEFAULT_PRESET, pickLook, movedUrl } from '../lib/themePresets';
import themeTransition, { easeChange } from '../lib/themeTransition';

// Sets light/dark on <html> straight away, so a transition's snapshot of
// the new look is already right (ThemeContext also does this, a beat later).
const paintMode = (m) => {
  const dark = m === 'dark' || (m === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
};

const MAX_BACKGROUNDS = 10;

// Signed out (sign in, register…): the Classic preset for the device's
// light or dark setting, wallpaper and all, following it as it changes.
// Shown only; nothing is saved.
const systemDark = () => !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
// Signed in but never picked a look: the default preset (shown, not saved).
const defaultLook = () => pickLook(THEME_PRESETS.find(p => p.id === DEFAULT_PRESET)?.look);
const signedOutLook = () => pickLook(THEME_PRESETS.find(p => p.id === (systemDark() ? 'dark' : 'light'))?.look);

const Ctx = createContext({});
export const useThemeCustomization = () => useContext(Ctx);

// Keys that belong to the old classic / "new UI" looks. Dropped on load so
// a stale value can't recolour anything.
const LEGACY_KEYS = ['bg', 'text', 'border', 'logo', 'critical', 'open', 'in_progress', 'on_hold', 'completed', 'modernUi', 'preset', 'mobile'];
const clean = (c) => {
  const out = { ...(c || {}) };
  LEGACY_KEYS.forEach(k => delete out[k]);
  // A built-in backdrop that moved into the app (themePresets.js).
  if (out.background) out.background = movedUrl(out.background);
  return out;
};

export function ThemeCustomizationProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const { mode, setMode } = useTheme();
  const uid = user?.id;
  const [colors, setColors] = useState(() => clean(loadThemeCache(uid)));
  const [backgrounds, setBackgrounds] = useState([]);
  const [savedThemes, setSavedThemes] = useState([]); // [{ id, name, colors }]
  const colorsRef = useRef(colors);
  useEffect(() => { colorsRef.current = colors; }, [colors]);

  useEffect(() => {
    if (authLoading) return undefined;
    if (!uid) {
      setMode('system');
      const show = () => {
        const look = signedOutLook();
        setColors(look);
        applyThemeColors(look);
        if (look.background) cacheBackgroundImage(look.background);
      };
      show();
      const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
      mq?.addEventListener('change', show);
      return () => { mq?.removeEventListener('change', show); clearThemeColors(); };
    }
    let cancelled = false;
    const cachedRaw = clean(loadThemeCache(uid));
    const cached = Object.keys(cachedRaw).length ? cachedRaw : defaultLook();
    setColors(cached);
    applyThemeColors(cached);
    if (cached.background) cacheBackgroundImage(cached.background);
    // Your own light/dark straight away (signed out followed the device).
    if (cached.mode) setMode(normalizeMode(cached.mode));
    (async () => {
      const prefs = await fetchUserPrefs(uid);
      if (cancelled) return;
      const has = prefs && prefs.theme_colors && typeof prefs.theme_colors === 'object' && Object.keys(clean(prefs.theme_colors)).length;
      if (!has && prefs) {
        // Never picked one: Forest, until they do.
        const look = defaultLook();
        setColors(look);
        applyThemeColors(look);
        if (look.mode) setMode(normalizeMode(look.mode));
        if (look.background) cacheBackgroundImage(look.background);
      } else if (has) {
        const remote = clean(prefs.theme_colors);
        setColors(remote);
        applyThemeColors(remote);
        saveThemeCache(uid, remote);
        if (remote.mode) setMode(normalizeMode(remote.mode));
        if (remote.background) cacheBackgroundImage(remote.background);
      }
    })();
    return () => { cancelled = true; };
  }, [uid, authLoading, setMode]);

  const refreshBackgrounds = useCallback(async () => {
    if (!uid) { setBackgrounds([]); return; }
    const { data } = await supabase.from('user_backgrounds')
      .select('id, url').eq('user_id', uid).order('created_at', { ascending: false });
    setBackgrounds(data || []);
  }, [uid]);
  const refreshThemes = useCallback(async () => {
    if (!uid) { setSavedThemes([]); return; }
    const { data } = await supabase.from('user_themes')
      .select('id, name, colors').eq('user_id', uid).order('created_at', { ascending: false });
    setSavedThemes(data || []);
  }, [uid]);
  useEffect(() => { refreshBackgrounds(); refreshThemes(); }, [refreshBackgrounds, refreshThemes]);

  const commit = useCallback((next, immediate = false) => {
    colorsRef.current = next;
    setColors(next);
    applyThemeColors(next);
    saveThemeCache(uid, next);
    if (immediate) saveUserPrefs(uid, { theme_colors: next });
    else saveUserPrefsDebounced(uid, { theme_colors: next });
  }, [uid]);

  // Edits ease into place (corners, colours, glass…); a new typeface or
  // backdrop image cross-fades.
  const smoothCommit = useCallback((next, immediate) => {
    const prev = colorsRef.current;
    const crossfade = (prev.font || '') !== (next.font || '') || (prev.background || '') !== (next.background || '');
    easeChange(() => commit(next, immediate), { crossfade });
  }, [commit]);

  const setColor = useCallback((key, value) => smoothCommit({ ...colorsRef.current, [key]: value }), [smoothCommit]);
  const setColorValues = useCallback((patch, immediate) => smoothCommit({ ...colorsRef.current, ...patch }, immediate), [smoothCommit]);
  const resetColor = useCallback((key) => {
    const next = { ...colorsRef.current };
    delete next[key];
    smoothCommit(next, true);
  }, [smoothCommit]);

  const setAccent = useCallback((hex) => {
    const next = { ...colorsRef.current };
    if (hex) next.accent = hex; else delete next.accent;
    smoothCommit(next, true);
  }, [smoothCommit]);

  const setThemeMode = useCallback((m) => {
    themeTransition(() => {
      setMode(m);
      paintMode(normalizeMode(m));
      commit({ ...colorsRef.current, mode: normalizeMode(m) }, true);
    });
  }, [commit, setMode]);

  // ── Background images ──
  const setBackground = useCallback((url) => {
    const next = { ...colorsRef.current };
    if (url) { next.background = url; cacheBackgroundImage(url); } else delete next.background;
    commit(next, true);
  }, [commit]);

  const uploadBackground = useCallback(async (file) => {
    if (!uid || !file) return null;
    if (backgrounds.length >= MAX_BACKGROUNDS) throw new Error(`You can save up to ${MAX_BACKGROUNDS} backgrounds.`);
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `backgrounds/${uid}/${Date.now()}.${ext}`;
    const contentType = file.type || (ext === 'mov' ? 'video/quicktime' : undefined);
    const url = await uploadFile(path, file, { upsert: true, contentType });
    const { error: insErr } = await supabase.from('user_backgrounds').insert({ user_id: uid, url });
    if (insErr) throw insErr;
    await refreshBackgrounds();
    return url;
  }, [uid, backgrounds.length, refreshBackgrounds]);

  const deleteBackground = useCallback(async (bg) => {
    if (!uid || !bg) return;
    const url = bg.url;
    const { error } = await supabase.from('user_backgrounds').delete().eq('id', bg.id);
    if (error) throw error;
    if (fileRefOf(url)) {
      const { data: others } = await supabase.from('user_backgrounds')
        .select('id').eq('user_id', uid).eq('url', url).limit(1);
      if (!others || !others.length) await removeFiles([url]).catch(() => {});
    }
    if (colorsRef.current.background === url) {
      const next = { ...colorsRef.current };
      delete next.background;
      commit(next, true);
    }
    clearBgCache(url);
    await refreshBackgrounds();
  }, [uid, commit, refreshBackgrounds]);

  // ── Themes: presets and your saved ones ──
  // Applying a look replaces only the look keys (mode, accent, background,
  // glass, tint, and corners and typeface when the look sets them); text
  // size and other accessibility settings stay put.
  const applyLook = useCallback((look) => {
    const next = { ...colorsRef.current };
    THEME_KEYS.forEach(k => { if (!STYLE_KEYS.includes(k) || (look && k in look)) delete next[k]; });
    Object.assign(next, pickLook(look));
    const m = normalizeMode(next.mode || 'system');
    next.mode = m;
    themeTransition(() => {
      setMode(m);
      paintMode(m);
      commit(next, true);
    }, { background: next.background });
    if (next.background) cacheBackgroundImage(next.background);
  }, [commit, setMode]);

  // Put a whole look back at once, with no transition: the theme lab's
  // undo and redo.
  const restoreLook = useCallback((look) => {
    const next = { ...colorsRef.current };
    THEME_KEYS.forEach(k => { delete next[k]; });
    Object.assign(next, pickLook(look));
    const m = normalizeMode(next.mode || 'system');
    next.mode = m;
    // Undo and redo ease back too; a different light/dark or backdrop
    // cross-fades.
    const prev = colorsRef.current;
    const crossfade = (prev.mode || '') !== m || (prev.font || '') !== (next.font || '') || (prev.background || '') !== (next.background || '');
    easeChange(() => {
      setMode(m);
      paintMode(m);
      commit(next, true);
    }, { crossfade });
    if (next.background) cacheBackgroundImage(next.background);
  }, [commit, setMode]);

  const saveTheme = useCallback(async (name) => {
    if (!uid || !name.trim()) return;
    const look = pickLook({ ...colorsRef.current, mode: colorsRef.current.mode || mode });
    const { error } = await supabase.from('user_themes').insert({ user_id: uid, name: name.trim(), colors: look });
    if (error) throw error;
    await refreshThemes();
  }, [uid, mode, refreshThemes]);

  const saveLook = useCallback(async (name, look) => {
    if (!uid || !name.trim()) return;
    const { error } = await supabase.from('user_themes').insert({ user_id: uid, name: name.trim(), colors: pickLook(look) });
    if (error) throw error;
    await refreshThemes();
  }, [uid, refreshThemes]);

  const deleteTheme = useCallback(async (id) => {
    if (!uid) return;
    const { error } = await supabase.from('user_themes').delete().eq('id', id);
    if (error) throw error;
    await refreshThemes();
  }, [uid, refreshThemes]);

  return (
    <Ctx.Provider value={{
      colors, activeColors: colors, setColor, setColorValues, resetColor,
      accent: colors.accent || '', setAccent,
      mode, setThemeMode,
      backgrounds, maxBackgrounds: MAX_BACKGROUNDS, setBackground, uploadBackground, deleteBackground,
      savedThemes, saveTheme, saveLook, deleteTheme, applyLook, restoreLook,
    }}>
      {children}
    </Ctx.Provider>
  );
}
