// ============================================================
// Appearance — what a person can change about the look
// ------------------------------------------------------------
// There is one design (src/styles/). On top of it each person picks:
//   mode           'light' | 'dark' | 'system'   (default light)
//   accent         a hex colour, or unset for ink (black / white)
//   background     an image or video URL, shown behind frosted-glass surfaces
//                  (videos loop muted; mp4 / mov / webm, up to 10 MB)
//   glassOpacity   0.1–0.98  how solid the surfaces over the image are
//   glassBlur      px        blur on the image
//   bgTint         hex       a colour wash over the image…
//   bgTintOpacity  0–0.9     …and how strong it is
//   bgBrightness   0.4–1.4   the image darker or brighter (1 = as uploaded)
//   bgSaturate     0–2       its colour, from grey to vivid (1 = as uploaded)
//   bgPosition     'top' | 'center' | 'bottom'  which part of the image stays in view
//   radius         'sharp' | 'soft' | 'round'   corners everywhere (soft = default)
//   font           '' (Inter) | a key of FONTS  the typeface
//   fontScale      whole-UI zoom (accessibility)
//   bold           heavier body text (accessibility)
//   subtaskColumns 1 | 2     checklist columns on task cards
// All of it is stored in user_preferences.theme_colors and cached in
// localStorage so the first paint is already right.
// ============================================================

export const ACCENTS = [
  { label: 'Ink', value: '' },
  { label: 'Indigo', value: '#4f46e5' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Teal', value: '#0d9488' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Amber', value: '#d97706' },
  { label: 'Orange', value: '#ea580c' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Pink', value: '#db2777' },
  { label: 'Violet', value: '#7c3aed' },
];

export const DEFAULT_BG_TINT = '#000000';
export const MAX_BG_TINT_OPACITY = 0.9;

export const FONT_SCALES = [
  { key: 0.9, label: 'Small' },
  { key: 1, label: 'Default' },
  { key: 1.1, label: 'Large' },
  { key: 1.25, label: 'Extra large' },
];

// Corners: the design's radii, scaled.
const BASE_RADII = { '--r-xs': 4, '--r-sm': 6, '--r': 8, '--r-md': 8, '--r-lg': 10, '--r-xl': 14 };
export const RADII = [
  { value: 'sharp', label: 'Sharp', scale: 0.35 },
  { value: 'soft', label: 'Soft', scale: 1 },
  { value: 'round', label: 'Round', scale: 1.7 },
];

// Typefaces. Anything but Inter (already loaded) is fetched from Google
// Fonts the first time it's picked.
export const FONTS = [
  { value: '', label: 'Inter', stack: null },
  { value: 'system', label: 'System', stack: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif" },
  { value: 'geist', label: 'Geist', family: 'Geist:wght@400..700', stack: "'Geist', 'Inter', system-ui, sans-serif" },
  { value: 'manrope', label: 'Manrope', family: 'Manrope:wght@400..700', stack: "'Manrope', 'Inter', system-ui, sans-serif" },
  { value: 'plex', label: 'IBM Plex', family: 'IBM+Plex+Sans:wght@400;500;600;700', stack: "'IBM Plex Sans', 'Inter', system-ui, sans-serif" },
  { value: 'grotesk', label: 'Space Grotesk', family: 'Space+Grotesk:wght@400..700', stack: "'Space Grotesk', 'Inter', system-ui, sans-serif" },
];
export function loadFont(f) {
  if (!f?.family || typeof document === 'undefined') return;
  const id = `tf-font-${f.value}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${f.family}&display=swap`;
  document.head.appendChild(link);
}

export const BG_POSITIONS = ['top', 'center', 'bottom'];
const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v != null ? Math.min(hi, Math.max(lo, n)) : d; };
export const bgBrightnessOf = (c) => clampNum(c?.bgBrightness, 0.4, 1.4, 1);
export const bgSaturateOf = (c) => clampNum(c?.bgSaturate, 0, 2, 1);

const MANAGED_VARS = ['--accent', '--accent-text', '--chart', '--glass-blur', '--glass-alpha', '--bg-tint', '--st-card-min', '--bg-bright', '--bg-sat', '--bg-pos', '--font', ...Object.keys(BASE_RADII)];

// ── Colour math ──
function parseHex(h) {
  let s = (h || '').trim().replace('#', '');
  if (s.length === 3) s = s.split('').map(c => c + c).join('');
  if (s.length !== 6 || /[^0-9a-f]/i.test(s)) return null;
  const n = parseInt(s, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
export const isHex = (h) => !!parseHex(h);
export function rgba(hex, a) {
  const c = parseHex(hex);
  return c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${a})` : hex;
}
/** Readable text on top of a colour. */
export function contrastText(hex) {
  const c = parseHex(hex);
  if (!c) return '#ffffff';
  const lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b);
  return lum > 168 ? '#141414' : '#ffffff';
}

// ── Video backgrounds ──
// Told apart by the file extension in the URL (uploads keep theirs).
export const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm'];
export const isVideoUrl = (url) => /\.(mp4|m4v|mov|webm)(\?|#|$)/i.test(url || '');
export const MAX_BG_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_BG_VIDEO_BYTES = 10 * 1024 * 1024;
/** A phone (same breakpoint as lib/useIsPhone): no video backgrounds there. */
export const onPhone = () => {
  try { return window.matchMedia('(max-width: 768px)').matches; } catch { return false; }
};
const reducedMotion = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

// One muted, looping <video> inside the background layer. Kept (not
// rebuilt) while the same URL stays active, so changing other settings
// doesn't restart it. With reduced motion it shows its first frame, still.
function setBgVideo(layer, url) {
  let v = layer.querySelector('video');
  if (!url) { if (v) v.remove(); return; }
  if (!v) {
    v = document.createElement('video');
    v.className = 'tf-bg-video';
    v.muted = true;
    v.defaultMuted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('muted', '');
    v.preload = 'auto';
    layer.appendChild(v);
  }
  if (v.getAttribute('src') !== url) v.setAttribute('src', url);
  if (reducedMotion()) { v.autoplay = false; v.pause(); }
  else { v.autoplay = true; const p = v.play(); if (p && p.catch) p.catch(() => {}); }
}

// ── Background image cache (the active image as a data URI) ──
const BG_CACHE_KEY = 'tf-bg-active';
export function loadBgCache() {
  try { return JSON.parse(localStorage.getItem(BG_CACHE_KEY)); } catch { return null; }
}
export function clearBgCache(url) {
  try {
    const c = loadBgCache();
    if (!url || (c && c.url === url)) localStorage.removeItem(BG_CACHE_KEY);
  } catch { /* ignore */ }
}
export async function cacheBackgroundImage(url) {
  if (!url || isVideoUrl(url)) return; // videos are far too big for localStorage
  const existing = loadBgCache();
  if (existing && existing.url === url) return;
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    if (blob.size > 3_000_000) return;
    const data = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
    localStorage.setItem(BG_CACHE_KEY, JSON.stringify({ url, data }));
  } catch { /* CORS / quota — the URL still works */ }
}

function bgLayer() {
  let el = document.getElementById('tf-bg-layer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'tf-bg-layer';
    el.setAttribute('aria-hidden', 'true');
    document.body.prepend(el);
  }
  return el;
}

// ── Apply / clear ──
export function clearThemeColors(clearBackground = true) {
  const r = document.documentElement;
  MANAGED_VARS.forEach(v => r.style.removeProperty(v));
  r.style.removeProperty('zoom');
  r.style.removeProperty('background-color');
  r.classList.remove('a11y-bold');
  r.classList.remove('chart-fixed');
  document.body.classList.remove('has-bg-image');
  if (clearBackground) {
    const layer = document.getElementById('tf-bg-layer');
    if (layer) { layer.style.backgroundImage = ''; setBgVideo(layer, null); }
  }
}

export function applyThemeColors(colors) {
  const root = document.documentElement;
  clearThemeColors(false);
  const c = colors || {};

  const scale = Number(c.fontScale) || 1;
  if (scale !== 1) root.style.setProperty('zoom', String(scale));
  if (c.bold) root.classList.add('a11y-bold');
  if (Number(c.subtaskColumns) === 2) root.style.setProperty('--st-card-min', '190px');

  const radius = RADII.find(r => r.value === c.radius);
  if (radius && radius.scale !== 1) {
    Object.entries(BASE_RADII).forEach(([v, px]) => root.style.setProperty(v, `${Math.round(px * radius.scale * 10) / 10}px`));
  }
  const font = FONTS.find(f => f.value && f.value === c.font);
  if (font) { loadFont(font); root.style.setProperty('--font', font.stack); }

  if (parseHex(c.accent)) {
    root.style.setProperty('--accent', c.accent);
    root.style.setProperty('--accent-text', contrastText(c.accent));
  }

  // Graph colour: 'accent', a hex, or unset (each chart's own colour —
  // yours on Home, the project's on a project).
  if (c.chart === 'accent' || parseHex(c.chart)) {
    root.style.setProperty('--chart', c.chart === 'accent' ? 'var(--accent)' : c.chart);
    root.classList.add('chart-fixed');
  }

  // Phones skip video backgrounds (battery, data): plain theme colours instead.
  if (c.background && !(isVideoUrl(c.background) && onPhone())) {
    const op = Math.min(Math.max(Number(c.glassOpacity) || 0.72, 0.1), 0.98);
    root.style.setProperty('--glass-alpha', String(op));
    const blur = c.glassBlur == null ? 14 : Number(c.glassBlur);
    root.style.setProperty('--glass-blur', `${blur}px`);
    const tintOp = Math.min(Math.max(Number(c.bgTintOpacity) || 0, 0), MAX_BG_TINT_OPACITY);
    const tintHex = parseHex(c.bgTint) ? c.bgTint : DEFAULT_BG_TINT;
    if (tintOp > 0) root.style.setProperty('--bg-tint', rgba(tintHex, tintOp));
    if (bgBrightnessOf(c) !== 1) root.style.setProperty('--bg-bright', String(bgBrightnessOf(c)));
    if (bgSaturateOf(c) !== 1) root.style.setProperty('--bg-sat', String(bgSaturateOf(c)));
    if (BG_POSITIONS.includes(c.bgPosition) && c.bgPosition !== 'center') root.style.setProperty('--bg-pos', `center ${c.bgPosition}`);
    const layer = bgLayer();
    if (isVideoUrl(c.background)) {
      layer.style.backgroundImage = '';
      setBgVideo(layer, c.background);
    } else {
      setBgVideo(layer, null);
      const cached = loadBgCache();
      const src = cached && cached.url === c.background ? cached.data : c.background;
      const next = `url("${src}")`;
      if (layer.style.backgroundImage !== next) layer.style.backgroundImage = next;
    }
    // The built-in theme backgrounds flow (styles/base.css, .bg-flow).
    layer.classList.toggle('bg-flow', /^\/themes\/(?!classic-|still\/)/.test(c.background));
    document.body.classList.add('has-bg-image');
  } else {
    const layer = document.getElementById('tf-bg-layer');
    if (layer) { layer.style.backgroundImage = ''; setBgVideo(layer, null); }
  }
}

// ── Cache ──
const KEY = (uid) => `tf-theme-colors-${uid || 'anon'}`;
export function loadThemeCache(uid) {
  try { const raw = localStorage.getItem(KEY(uid)); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
export function saveThemeCache(uid, colors) {
  try { localStorage.setItem(KEY(uid), JSON.stringify(colors || {})); } catch { /* ignore */ }
}

/** Paint the cached look before React renders, so reloads don't flash. */
export function applyCachedThemeEarly() {
  try {
    let best = null;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('tf-theme-colors-') === 0) {
        const c = JSON.parse(localStorage.getItem(k) || '{}');
        if (c && Object.keys(c).length) {
          best = c;
          if (!k.endsWith('-anon')) break;
        }
      }
    }
    if (best) applyThemeColors(best);
  } catch { /* fall back to the defaults */ }
}
