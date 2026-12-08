import { pickLook } from './themePresets';
import { copyText } from './events';

// A theme travels inside its link: /theme?d=<base64url JSON>. Nothing is
// stored on a server; backgrounds are already public URLs.
const PENDING = 'tf-pending-theme';

const toB64Url = (str) => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64Url = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

export function encodeTheme({ name, look, from }) {
  return toB64Url(JSON.stringify({ v: 1, n: (name || 'Shared theme').slice(0, 40), l: pickLook(look), f: from || '' }));
}

export function decodeTheme(d) {
  try {
    const o = JSON.parse(fromB64Url(d || ''));
    if (!o || typeof o.l !== 'object') return null;
    const look = pickLook(o.l);
    // Only plain values; a background must be an http(s) or /themes URL.
    if (look.background && !/^(https?:\/\/|\/themes\/)/.test(look.background)) delete look.background;
    return { name: String(o.n || 'Shared theme').slice(0, 40), look, from: String(o.f || '').slice(0, 60) };
  } catch {
    return null;
  }
}

export const themeLink = (theme) => `${window.location.origin}/theme?d=${encodeTheme(theme)}`;
export const copyThemeLink = (theme) => copyText(themeLink(theme), 'Theme link copied');

// Opened a theme link while signed out: hold on to it until they're in.
export const stashPendingTheme = (d) => { try { localStorage.setItem(PENDING, d); } catch { /* ignore */ } };
export const takePendingTheme = () => {
  try { const d = localStorage.getItem(PENDING); localStorage.removeItem(PENDING); return d; } catch { return null; }
};
