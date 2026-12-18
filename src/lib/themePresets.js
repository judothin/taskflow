// Ready-made looks people can pick in Appearance settings and when they
// first sign up. A look is only these keys; text size, bold and the like
// belong to Accessibility and are never touched by picking a theme.
export const THEME_KEYS = ['mode', 'accent', 'chart', 'background', 'glassOpacity', 'glassBlur', 'bgTint', 'bgTintOpacity', 'bgBrightness', 'bgSaturate', 'bgPosition', 'radius', 'font'];
const GLASS_KEYS = ['glassOpacity', 'glassBlur', 'bgTint', 'bgTintOpacity', 'bgBrightness', 'bgSaturate', 'bgPosition'];
// Corners and typeface: a theme that doesn't set them leaves yours as they
// are, and two looks only differ on them when both set them.
export const STYLE_KEYS = ['radius', 'font'];

const bg = (name) => `/themes/${name}.jpg`;
export const thumbFor = (url) => {
  const m = /^\/themes\/((?:still\/)?)([\w-]+)\.jpg$/.exec(movedUrl(url) || '');
  return m ? `/themes/${m[1]}thumbs/${m[2]}.jpg` : url;
};

// The built-in looks' backdrops ship with the app (public/themes/still). They
// used to point at uploads on the file server, which went when those
// uploads were deleted; looks saved or shared with the old address get the
// built-in copy instead.
const MOVED = {
  'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797541218560.jpg': '/themes/still/dark.jpg',
  'https://files.palmerindustries.com/files/backgrounds/8ef55260-c8a3-436e-8329-3eff2b8b7326/1797517704732.png': '/themes/still/forest.jpg',
  'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797540825963.jpg': '/themes/still/flare.jpg',
  'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797541483988.jpg': '/themes/still/tide.jpg',
  'https://files.palmerindustries.com/files/backgrounds/cd2917b4-0035-4c03-94a4-c5418f195094/1797541688256.jpg': '/themes/still/ocean.jpg'
};
export const movedUrl = (url) => MOVED[url] || url;

// Forest is everyone's look until they pick their own (ThemeCustomizationContext).
export const DEFAULT_PRESET = 'forest';

export const THEME_PRESETS = [
  // Violet silk (light) and iridescent glass (dark) behind heavily frosted glass.
  { id: 'light', name: 'Classic light', look: { mode: 'light', chart: 'accent', background: bg('classic-light'), glassOpacity: 0.55, glassBlur: 40, bgTint: '#ffffff', bgTintOpacity: 0.5 } },
  { id: 'dark', name: 'Classic dark', look: { mode: 'dark', accent: '#c8a9fe', chart: '#ffffff', background: '/themes/still/dark.jpg', glassOpacity: 0.55, glassBlur: 40, bgTint: '#050505', bgTintOpacity: 0.79 } },
  // Kordelo's default: a green-to-amber glow under solid dark glass.
  { id: 'forest', name: 'Forest', look: { mode: 'dark', accent: '#9fea76', chart: '#ffffff', background: '/themes/still/forest.jpg', glassOpacity: 0.73, glassBlur: 0, bgTint: '#000000', bgTintOpacity: 0.51 } },
  // Light: blue and orange light streaks under frosted white glass.
  { id: 'flare', name: 'Flare', look: { mode: 'light', accent: '#2563eb', chart: '#ee6d11', background: '/themes/still/flare.jpg', glassOpacity: 0.55, glassBlur: 22, bgTint: '#ffffff', bgTintOpacity: 0.69 } },
  // Light: a blue-to-teal wave behind heavily frosted white glass.
  { id: 'tide', name: 'Tide', look: { mode: 'light', accent: '#3b0269', chart: 'accent', background: '/themes/still/tide.jpg', glassOpacity: 0.55, glassBlur: 100, bgTint: '#ffffff', bgTintOpacity: 0.74 } },
  // Dark: deep water behind lightly tinted glass.
  { id: 'ocean', name: 'Ocean', look: { mode: 'dark', accent: '#a9cafe', chart: '#ffffff', background: '/themes/still/ocean.jpg', glassOpacity: 0.55, glassBlur: 35, bgTint: '#050505', bgTintOpacity: 0.21 } },
];

/** Just the look keys of a colors object (drops unset ones). */
export function pickLook(colors) {
  const out = {};
  THEME_KEYS.forEach(k => { if (colors?.[k] != null && colors[k] !== '') out[k] = colors[k]; });
  if (out.background) out.background = movedUrl(out.background);
  return out;
}

/** True when two looks are the same theme (light vs system counts as different). */
export function sameLook(a, b) {
  const x = pickLook(a), y = pickLook(b);
  // Glass only matters when there's a background to see it on.
  if (!x.background) GLASS_KEYS.forEach(k => delete x[k]);
  if (!y.background) GLASS_KEYS.forEach(k => delete y[k]);
  STYLE_KEYS.forEach(k => { if (!(k in x) || !(k in y)) { delete x[k]; delete y[k]; } });
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) {
    const va = x[k], vb = y[k];
    if (k === 'mode' && (va || 'system') === (vb || 'system')) continue;
    if (typeof va === 'string' && typeof vb === 'string' ? va.toLowerCase() !== vb.toLowerCase() : String(va) !== String(vb)) return false;
  }
  return true;
}
