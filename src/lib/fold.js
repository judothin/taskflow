// Show more / Show less, "N completed" and other folds: the box grows or
// shrinks to its new height instead of jumping.
//
// Opening: the change is made straight away and the box grows from its old
// height to the new one, the new rows fading in.
// Closing: the box shrinks first, with everything still in it (the rows
// leaving fade out), and the change is made when it's done, so nothing
// vanishes before it's folded away.
//
//   toggleFold(ref.current, open, setOpen, { closed: withClass('is-clamped') })
//   toggleFold(ref.current, showDone, setShowDone, { closed: hiding('.is-done'), rows: '.is-done' })

import { flushSync } from 'react-dom';

const MS = 340;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The closed look, for measuring: the box takes `cls` for a moment. */
export const withClass = (cls) => (el) => {
  const had = el.classList.contains(cls);
  el.classList.add(cls);
  return () => { if (!had) el.classList.remove(cls); };
};

/** The closed look, for measuring: the rows matching `sel` hidden for a moment. */
export const hiding = (sel) => (el) => {
  const rows = [...el.querySelectorAll(sel)];
  const was = rows.map(r => r.style.display);
  rows.forEach(r => { r.style.display = 'none'; });
  return () => rows.forEach((r, i) => { r.style.display = was[i]; });
};

/**
 * Fold `el` open or closed. `closed(el)` puts the closed look on for a
 * moment (to measure it) and returns how to take it off; `rows` picks the
 * rows that appear or leave, so they fade.
 */
export function toggleFold(el, open, setOpen, { closed, rows } = {}) {
  const next = !open;
  if (!el || reduced() || (!next && !closed)) { setOpen(next); return; }

  // A fold still running ends where it was going before this one starts.
  el._foldEnd?.();

  const from = el.offsetHeight;
  let to;
  if (next) {
    flushSync(() => setOpen(true));
    to = el.offsetHeight;
  } else {
    const undo = closed(el);
    to = el.offsetHeight;
    undo();
  }
  if (Math.abs(to - from) < 2) { if (!next) setOpen(false); return; }

  const overflow = el.style.overflow;
  el.style.overflow = 'hidden';
  const anims = [el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: MS, easing: EASE, fill: 'forwards' })];
  if (rows) {
    el.querySelectorAll(rows).forEach(r => anims.push(r.animate(
      next ? [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 1 }, { opacity: 0 }],
      { duration: next ? MS : MS * 0.6, easing: EASE, fill: next ? 'backwards' : 'forwards' },
    )));
  }

  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    el._foldEnd = null;
    if (!next) flushSync(() => setOpen(false));
    anims.forEach(a => a.cancel());
    el.style.overflow = overflow;
  };
  el._foldEnd = end;
  anims[0].onfinish = end;
}
