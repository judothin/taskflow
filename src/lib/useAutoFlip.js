import { useLayoutEffect, useRef } from 'react';

// ============================================================
// Rows and cards glide to their new places when a list reorders itself:
// a new sort, a filter, a task changing group or column, someone else's
// edit arriving. Pass the list's container and a key that changes with its
// order (the ids, joined). When the key changes, the old positions are read
// during render, before React touches the page, and each item that moved
// slides from there to where it now is.
//
//   const ref = useRef(null);
//   useAutoFlip(ref, ids.join('|'));
//   <div ref={ref}> …items with data-task-id… </div>
//
// Items that are new just appear (they have their own entrance). Skipped
// while a dragged card is settling (it glides on its own), for very long
// lists, and when the viewer prefers less motion.
// ============================================================

const DURATION = 340;
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const MAX = 250;

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const zoomOf = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

function measure(root) {
  if (!root) return null;
  const els = root.querySelectorAll('[data-task-id]');
  if (!els.length || els.length > MAX) return null;
  const out = new Map();
  els.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width || r.height) out.set(el.getAttribute('data-task-id'), r);
  });
  return out;
}

export default function useAutoFlip(ref, key) {
  const last = useRef(key);
  const before = useRef(null);
  // Read the old layout while the page still shows it (this render hasn't
  // been committed yet). Only when the order is about to change.
  if (last.current !== key) {
    last.current = key;
    before.current = typeof document !== 'undefined' && !reduced() && !document.querySelector('.tf-lift') ? measure(ref.current) : null;
  }
  useLayoutEffect(() => {
    const prev = before.current;
    before.current = null;
    if (!prev || !ref.current) return;
    const z = zoomOf();
    ref.current.querySelectorAll('[data-task-id]').forEach(el => {
      const from = prev.get(el.getAttribute('data-task-id'));
      if (!from || el.dataset.leaving) return;
      const to = el.getBoundingClientRect();
      const dx = (from.left - to.left) / z, dy = (from.top - to.top) / z;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      // `translate`, not `transform`: never fights hover lifts or entrances.
      el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: DURATION, easing: EASING });
    });
  }, [key, ref]);
}
