import { flushSync } from 'react-dom';

// Switching themes: the new look spreads out from where you clicked in a
// soft-edged circle over a still of the old one (View Transitions). Browsers
// without it, and people who ask for reduced motion, get a gentle fade.

let last = null;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { last = { x: e.clientX, y: e.clientY, t: Date.now() }; }, { capture: true, passive: true });
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const DURATION = 820;
const FEATHER = 140; // px of soft edge on the circle
const EASE = 'cubic-bezier(0.45, 0.05, 0.25, 1)';

/** Waits (briefly) until a background is ready, so it's there as the reveal starts. */
function preload(url) {
  if (!url) return Promise.resolve();
  const video = /\.(mp4|m4v|mov|webm)(\?|#|$)/i.test(url);
  return Promise.race([
    new Promise((resolve) => {
      if (video) {
        const v = document.createElement('video');
        v.muted = true; v.preload = 'auto';
        v.onloadeddata = v.onerror = () => resolve();
        v.src = url;
      } else {
        const img = new Image();
        img.onload = img.onerror = () => resolve();
        img.src = url;
        if (img.decode) img.decode().then(resolve, resolve);
      }
    }),
    new Promise((resolve) => setTimeout(resolve, 1200)),
  ]);
}

function fade(apply) {
  const root = document.documentElement;
  root.classList.add('theme-fading');
  apply();
  clearTimeout(fade.t);
  fade.t = setTimeout(() => root.classList.remove('theme-fading'), 520);
}

// The reveal's soft edge is a radial mask whose radius (--tf-reveal) is
// animated. Registered so it interpolates smoothly.
let registered = false;
function register() {
  if (registered) return;
  registered = true;
  try { window.CSS?.registerProperty?.({ name: '--tf-reveal', syntax: '<length>', inherits: false, initialValue: '0px' }); } catch { /* already registered */ }
}

export default async function themeTransition(apply, { background } = {}) {
  await preload(background);
  if (reduced() || !document.startViewTransition) { fade(apply); return; }
  register();

  const root = document.documentElement;
  // The page is zoomed (UI scale), but the transition layer isn't: work in
  // its coordinates so the circle really reaches every corner.
  const z = parseFloat(getComputedStyle(root).zoom) || 1;
  const vw = window.innerWidth / z, vh = window.innerHeight / z;
  const fresh = last && Date.now() - last.t < 1500;
  const x = fresh ? last.x / z : vw / 2;
  const y = fresh ? last.y / z : 0;
  const r = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y)) + FEATHER;

  let style = document.getElementById('tf-reveal-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'tf-reveal-style';
    document.head.appendChild(style);
  }
  const mask = `radial-gradient(circle at ${x}px ${y}px, #000 calc(var(--tf-reveal) - ${FEATHER}px), transparent var(--tf-reveal))`;
  style.textContent = `::view-transition-new(root) { -webkit-mask-image: ${mask}; mask-image: ${mask}; }`;

  root.classList.add('theme-revealing');
  const t = document.startViewTransition(() => { flushSync(apply); });
  t.ready.then(() => {
    root.animate(
      { '--tf-reveal': ['0px', `${r}px`] },
      { duration: DURATION, easing: EASE, fill: 'forwards', pseudoElement: '::view-transition-new(root)' },
    );
    // The old look eases back a touch as it's covered.
    root.animate(
      { filter: ['brightness(1)', 'brightness(0.92)'] },
      { duration: DURATION, easing: EASE, fill: 'forwards', pseudoElement: '::view-transition-old(root)' },
    );
  }).catch(() => {});
  t.finished.finally(() => {
    root.classList.remove('theme-revealing');
    style.textContent = '';
  });
}
