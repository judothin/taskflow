import React, { useState } from 'react';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { THEME_PRESETS, sameLook, thumbFor } from '../lib/themePresets';
import { isVideoUrl } from '../lib/themeColors';
import useIsPhone from '../lib/useIsPhone';
import { Icon, toast, fullName } from '../ui';
import { useAuth } from '../context/AuthContext';
import { copyThemeLink } from '../lib/themeShare';
import './ThemePicker.css';

const hexA = (hex, a) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
const BARS = [2, 4, 1.5, 5, 3, 6];

/**
 * A little picture of a look, as close to the real thing as fits: its
 * background (a still frame for videos), tint, a glass window at the look's
 * opacity and blur, its accent button and its graph colour.
 */
export function ThemeSwatch({ look }) {
  const mode = look.mode || 'system';
  const dark = mode === 'dark';
  const url = look.background || '';
  const video = isVideoUrl(url);
  const img = url && !video ? thumbFor(url) : null;
  const glass = url ? Math.min(Math.max(Number(look.glassOpacity) || 0.72, 0.1), 0.98) : 1;
  const blur = url ? (look.glassBlur == null ? 14 : Number(look.glassBlur)) / 3 : 0;
  const tint = url && Number(look.bgTintOpacity) > 0 ? hexA(look.bgTint || '#000000', Number(look.bgTintOpacity)) : null;
  const ink = dark ? '#fafafa' : '#18181b';
  const accent = look.accent || ink;
  const chart = look.chart === 'accent' ? accent : (look.chart || (dark ? '#3fbf68' : '#22a447'));
  const win = mode === 'system' ? `rgba(128, 128, 128, ${glass * 0.5})` : dark ? `rgba(28, 28, 31, ${glass})` : `rgba(255, 255, 255, ${glass})`;
  return (
    <span className={`tp-prev tp-${mode} ${/^\/themes\/(?!classic-|still\/)/.test(url) ? 'tp-flow' : ''}`} style={img ? { backgroundImage: `url("${img}")` } : undefined} aria-hidden="true">
      {video && <video className="tp-still" src={`${url}#t=0.5`} muted playsInline preload="metadata" tabIndex={-1} />}
      {tint && <span className="tp-tint" style={{ background: tint }} />}
      <span className="tp-win" style={{ background: win, WebkitBackdropFilter: `blur(${blur}px)`, backdropFilter: `blur(${blur}px)` }}>
        <span className="tp-bar" />
        <span className="tp-line" />
        <span className="tp-pill" style={{ background: accent }} />
        <span className="tp-bars">
          {BARS.map((h, i) => <i key={i} style={{ height: `${h}px`, background: chart }} />)}
        </span>
      </span>
      {video && <span className="tp-vid"><Icon name="play" size={9} stroke={2.6} /></span>}
    </span>
  );
}

function Tile({ name, look, on, onPick, onDelete, onShare, i }) {
  return (
    <div className={`tp-tile ${on ? 'is-on' : ''}`} style={{ '--i': i }}>
      <button type="button" className="tp-pick" onClick={onPick} aria-pressed={on} aria-label={`Use the ${name} theme`}>
        <ThemeSwatch look={look} />
        <span className="tp-name">
          <span className="truncate">{name}</span>
          {on && <Icon name="check" size={13} stroke={2.6} className="tp-check" />}
        </span>
      </button>
      {onShare && (
        <button type="button" className="tp-share" onClick={onShare} aria-label={`Copy a link to the ${name} theme`} title="Copy link to share">
          <Icon name="link" size={11} stroke={2.4} />
        </button>
      )}
      {onDelete && (
        <button type="button" className="tp-del" onClick={onDelete} aria-label={`Delete the ${name} theme`} title="Delete">
          <Icon name="x" size={11} stroke={2.6} />
        </button>
      )}
    </div>
  );
}

/** The ready-made themes. Picking one applies it straight away. */
const useSharer = () => {
  const { profile } = useAuth();
  const from = fullName(profile) || '';
  return (name, look) => copyThemeLink({ name, look, from });
};

export function ThemePresets({ share = false }) {
  const { colors, mode, applyLook } = useThemeCustomization();
  const shareLook = useSharer();
  const current = { ...colors, mode: colors.mode || mode };
  const isPhone = useIsPhone();
  return (
    <div className="tp-grid stagger">
      {THEME_PRESETS.filter(p => !(isPhone && isVideoUrl(p.look.background))).map((p, i) => (
        <Tile key={p.id} i={i} name={p.name} look={p.look} on={sameLook(current, p.look)} onPick={() => applyLook(p.look)} onShare={share ? () => shareLook(p.name, p.look) : undefined} />
      ))}
    </div>
  );
}

/** Your own saved looks, plus saving the current one under a name. */
export function SavedThemes() {
  const { colors, mode, applyLook, savedThemes, saveTheme, deleteTheme } = useThemeCustomization();
  const shareLook = useSharer();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const current = { ...colors, mode: colors.mode || mode };
  const already = savedThemes.find(t => sameLook(current, t.colors));
  const isPhone = useIsPhone();
  const shown = isPhone ? savedThemes.filter(t => !isVideoUrl(t.colors?.background)) : savedThemes;

  const save = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await saveTheme(name);
      toast(`Saved “${name.trim()}”`);
      setName('');
    } catch (err) {
      toast(err.message || 'Couldn’t save the theme', { icon: 'alert' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (t) => {
    try { await deleteTheme(t.id); toast(`Deleted “${t.name}”`); } catch (err) { toast(err.message || 'Couldn’t delete it', { icon: 'alert' }); }
  };

  return (
    <div className="tp-saved">
      <form className="tp-save" onSubmit={save}>
        <input
          className="input"
          placeholder={already ? `Same as “${already.name}”` : 'Name your current look…'}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          aria-label="Theme name"
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim() || busy}>
          {busy ? <span className="spinner spinner-sm" /> : <Icon name="plus" size={13} stroke={2.4} />}Save theme
        </button>
        <button type="button" className="btn btn-sm" onClick={() => shareLook(already?.name || name.trim() || 'My theme', current)} title="Copy a link anyone can open to use this look">
          <Icon name="link" size={13} />Share current look
        </button>
      </form>
      {savedThemes.length > 0 ? (
        <div className="tp-grid stagger">
          {shown.map((t, i) => (
            <Tile key={t.id} i={i} name={t.name} look={t.colors || {}} on={sameLook(current, t.colors)} onPick={() => applyLook(t.colors || {})} onShare={() => shareLook(t.name, t.colors || {})} onDelete={() => remove(t)} />
          ))}
        </div>
      ) : (
        <p className="tp-empty">Nothing saved yet. Set up colours and a background you like, then save them here to switch back any time.</p>
      )}
    </div>
  );
}
