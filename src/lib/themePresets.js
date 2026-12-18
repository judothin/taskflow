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

// Forest is everyone's look until they pick their own (ThemeCustomizationContext).
export const DEFAULT_PRESET = 'forest';

export const THEME_PRESETS = [
  // Violet silk (light) and iridescent glass (dark) behind heavily frosted glass.
  { id: 'light', name: 'Classic light', look: { mode: 'light', chart: 'accent', background: bg('classic-light'), glassOpacity: 0.55, glassBlur: 40, bgTint: '#ffffff', bgTintOpacity: 0.5 } },
  { id: 'dark', name: 'Classic dark', look: { mode: 'dark', accent: '#c8a9fe', chart: '#ffffff', background: 'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797541218560.jpg', glassOpacity: 0.55, glassBlur: 40, bgTint: '#050505', bgTintOpacity: 0.79 } },
  // Kordelo's default: a green-to-amber glow under solid dark glass.
  { id: 'forest', name: 'Forest', look: { mode: 'dark', accent: '#9fea76', chart: '#ffffff', background: 'https://files.palmerindustries.com/files/backgrounds/8ef55260-c8a3-436e-8329-3eff2b8b7326/1797517704732.png', glassOpacity: 0.73, glassBlur: 0, bgTint: '#000000', bgTintOpacity: 0.51 } },
  // Light: blue and orange light streaks under frosted white glass.
  { id: 'flare', name: 'Flare', look: { mode: 'light', accent: '#2563eb', chart: '#ee6d11', background: 'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797540825963.jpg', glassOpacity: 0.55, glassBlur: 22, bgTint: '#ffffff', bgTintOpacity: 0.69 } },
  // Light: a blue-to-teal wave behind heavily frosted white glass.
  { id: 'tide', name: 'Tide', look: { mode: 'light', accent: '#3b0269', chart: 'accent', background: 'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797541483988.jpg', glassOpacity: 0.55, glassBlur: 100, bgTint: '#ffffff', bgTintOpacity: 0.74 } },
  // Dark: deep water behind lightly tinted glass.
  { id: 'ocean', name: 'Ocean', look: { mode: 'dark', accent: '#a9cafe', chart: '#ffffff', background: 'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797541688256.jpg', glassOpacity: 0.55, glassBlur: 35, bgTint: '#050505', bgTintOpacity: 0.21 } },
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
