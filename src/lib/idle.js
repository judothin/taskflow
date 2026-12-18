/**
 * Is the app in the background? True while the window isn't focused (you
 * clicked into another window) or the tab is hidden.
 *
 * While idle, <html> carries .tf-idle, which pauses every CSS animation (see
 * base.css), and canvas effects stop drawing via onIdleChange(). Nothing is
 * lost: everything picks up where it was when you come back.
 */

let idle = false;
const listeners = new Set();

// Only a real blur (you clicked into another window) counts as unfocused.
// Phones, iPhones especially, can report hasFocus() false from the start
// until the first tap; pausing then would freeze every entrance animation
// at its first, invisible frame and leave the page blank.
let blurred = false;
const compute = () => document.visibilityState === 'hidden' || blurred;

function update() {
  const next = compute();
  if (next === idle) return;
  idle = next;
  document.documentElement.classList.toggle('tf-idle', idle);
  listeners.forEach(fn => fn(idle));
}

export const isIdle = () => idle;

/** Calls fn(idle) on every change. Returns an unsubscribe function. */
export function onIdleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function watchIdle() {
  // Focus moving into an iframe of this page also fires blur on the window,
  // so check a moment later whether the document still has focus.
  const later = () => setTimeout(() => { blurred = !document.hasFocus(); update(); }, 0);
  const back = () => { blurred = false; update(); };
  window.addEventListener('blur', later);
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', update);
  // Any click or key here means the window is in use again.
  window.addEventListener('pointerdown', back, true);
  update();
}
