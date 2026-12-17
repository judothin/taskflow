// Ready-made looks people can pick in Appearance settings and when they
// first sign up. A look is only these keys; text size, bold and the like
// belong to Accessibility and are never touched by picking a theme.
export const THEME_KEYS = ['mode', 'accent', 'chart', 'background', 'glassOpacity', 'glassBlur', 'bgTint', 'bgTintOpacity'];
const GLASS_KEYS = ['glassOpacity', 'glassBlur', 'bgTint', 'bgTintOpacity'];

const bg = (name) => `/themes/${name}.jpg`;
export const thumbFor = (url) => {
  const m = /^\/themes\/([\w-]+)\.jpg$/.exec(url || '');
  return m ? `/themes/thumbs/${m[1]}.jpg` : url;
};

export const THEME_PRESETS = [
  // Violet silk (light) and iridescent glass (dark) behind heavily frosted glass.
  { id: 'light', name: 'Classic light', look: { mode: 'light', chart: 'accent', background: bg('classic-light'), glassOpacity: 0.55, glassBlur: 40, bgTint: '#ffffff', bgTintOpacity: 0.5 } },
  { id: 'dark', name: 'Classic dark', look: { mode: 'dark', accent: '#c8a9fe', chart: '#ffffff', background: bg('classic-dark'), glassOpacity: 0.55, glassBlur: 22, bgTint: '#000000', bgTintOpacity: 0.5 } },
  { id: 'midnight', name: 'Midnight', look: { mode: 'dark', chart: 'accent', accent: '#818cf8' } },
  { id: 'ocean', name: 'Ocean', look: { mode: 'dark', chart: 'accent', accent: '#38bdf8', background: bg('ocean'), glassOpacity: 0.7, glassBlur: 16 } },
  { id: 'forest', name: 'Forest', look: { mode: 'dark', chart: 'accent', accent: '#4ade80', background: bg('forest'), glassOpacity: 0.72, glassBlur: 16 } },
  { id: 'sunset', name: 'Sunset', look: { mode: 'dark', chart: 'accent', accent: '#fb923c', background: bg('sunset'), glassOpacity: 0.7, glassBlur: 18 } },
  { id: 'aurora', name: 'Aurora', look: { mode: 'dark', chart: 'accent', accent: '#2dd4bf', background: bg('aurora'), glassOpacity: 0.7, glassBlur: 16 } },
  { id: 'blossom', name: 'Blossom', look: { mode: 'light', chart: 'accent', accent: '#db2777', background: bg('blossom'), glassOpacity: 0.78, glassBlur: 14 } },
  { id: 'dune', name: 'Dune', look: { mode: 'light', chart: 'accent', accent: '#c2410c', background: bg('dune'), glassOpacity: 0.78, glassBlur: 14 } },
  { id: 'mist', name: 'Mist', look: { mode: 'light', chart: 'accent', accent: '#2563eb', background: bg('mist'), glassOpacity: 0.78, glassBlur: 14 } },
];

/** Just the look keys of a colors object (drops unset ones). */
export function pickLook(colors) {
  const out = {};
  THEME_KEYS.forEach(k => { if (colors?.[k] != null && colors[k] !== '') out[k] = colors[k]; });
  return out;
}

/** True when two looks are the same theme (light vs system counts as different). */
export function sameLook(a, b) {
  const x = pickLook(a), y = pickLook(b);
  // Glass only matters when there's a background to see it on.
  if (!x.background) GLASS_KEYS.forEach(k => delete x[k]);
  if (!y.background) GLASS_KEYS.forEach(k => delete y[k]);
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) {
    const va = x[k], vb = y[k];
    if (k === 'mode' && (va || 'system') === (vb || 'system')) continue;
    if (typeof va === 'string' && typeof vb === 'string' ? va.toLowerCase() !== vb.toLowerCase() : String(va) !== String(vb)) return false;
  }
  return true;
}
