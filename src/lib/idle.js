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

const compute = () => document.visibilityState === 'hidden' || !document.hasFocus();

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
  const later = () => setTimeout(update, 0);
  window.addEventListener('blur', later);
  window.addEventListener('focus', update);
  document.addEventListener('visibilitychange', update);
  // Any click or key here means the window is in use again.
  window.addEventListener('pointerdown', update, true);
  update();
}
