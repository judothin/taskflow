import { useEffect } from 'react';

// ══════════════════════════════════════════════════════════════
// Swipe a bottom sheet down to dismiss it.
// --------------------------------------------------------------
// On a phone every popup (dialogs, the task sheet, "More", the project
// sheet, dropdown menus) rises from the bottom, so it can be pushed back down,
// from anywhere on it, the way iOS sheets work:
//
//   - It follows the finger 1:1. Pulling up barely moves it (it's at its top).
//   - The drag only starts when whatever is under the finger is already
//     scrolled to its top, so flicking down through a long form scrolls it.
//   - Let go past a quarter of its height, or with a downward flick, and it
//     carries on off the bottom at the speed it was going; otherwise it
//     springs back.
//
// It moves the sheet with the `translate` property, not `transform`: the
// opening animation (Phone.css, ps-up) holds `transform` once it's done, and
// an animation always wins over an inline style, so a transform-based drag
// never showed. `translate` is separate and adds on top.
//
// Applied by ModalPortal to whatever popup it contains.
// ══════════════════════════════════════════════════════════════

const SHEETS = '.sheet, .dialog, .more-sheet, .psheet, .menu';
const LOCK_PX = 8;             // movement before deciding: drag the sheet, or scroll
const DISMISS_FRACTION = 0.25; // of its height
const DISMISS_VELOCITY = 0.45; // px/ms, a downward flick
const SPRING = 'cubic-bezier(0.32, 0.72, 0, 1)';

// Something under the finger that's scrolled down scrolls first.
function blocksDrag(target, sheet) {
  for (let el = target; el && el !== sheet.parentElement; el = el.parentElement) {
    if (el instanceof Element && el.scrollTop > 0) return true;
    if (el === sheet) break;
  }
  return false;
}
// Sliders and text being edited keep their own drags.
const isField = (el) => el && el.closest?.('input[type="range"], textarea:focus, [contenteditable="true"]:focus');

export default function useSheetGestures(rootRef, onDismiss, enabled = true) {
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root || !onDismiss) return undefined;
    // Found on each touch, not once: some popups (the task sheet) load
    // their content a moment after the portal opens.
    let sheet = null;

    let start = null; // { x, y }
    let mode = null;  // null (undecided) | 'drag' | 'native'
    let dy = 0;
    let samples = []; // [time, y], for the release velocity
    let gone = false;

    const set = (y, transition) => {
      sheet.style.transition = transition || 'none';
      sheet.style.translate = y ? `0 ${y}px` : '';
    };

    const onStart = (e) => {
      sheet = e.target.closest?.(SHEETS);
      if (!sheet || !root.contains(sheet) || gone || e.touches.length !== 1 || isField(e.target)) { start = null; return; }
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY };
      mode = null;
      dy = 0;
      samples = [[e.timeStamp, t.clientY]];
    };

    const onMove = (e) => {
      if (!start) return;
      const t = e.touches[0];
      const mx = t.clientX - start.x;
      const my = t.clientY - start.y;
      if (!mode) {
        if (Math.abs(mx) < LOCK_PX && Math.abs(my) < LOCK_PX) return;
        mode = my > 0 && Math.abs(my) > Math.abs(mx) && !blocksDrag(e.target, sheet) ? 'drag' : 'native';
        if (mode === 'drag') start = { x: t.clientX, y: t.clientY }; // no jump at the lock
      }
      if (mode !== 'drag') return;
      e.preventDefault();
      const raw = t.clientY - start.y;
      dy = raw > 0 ? raw : -Math.sqrt(-raw) * 2; // up: a little give, no more
      set(dy);
      samples.push([e.timeStamp, t.clientY]);
      if (samples.length > 6) samples.shift();
    };

    const onEnd = () => {
      if (!start) return;
      start = null;
      if (mode !== 'drag') return;
      const [t0, y0] = samples[0];
      const [t1, y1] = samples[samples.length - 1];
      const v = (y1 - y0) / Math.max(t1 - t0, 1); // px/ms
      const h = sheet.offsetHeight;
      if ((dy > h * DISMISS_FRACTION && v > -0.1) || v > DISMISS_VELOCITY) {
        // Off the bottom at the speed it was already going.
        gone = true;
        const left = h - dy + 24;
        const ms = Math.round(Math.min(320, Math.max(160, left / Math.max(v, 1.2))));
        set(h + 24, `translate ${ms}ms cubic-bezier(0.2, 0.6, 0.35, 1)`);
        root.classList.add('is-swiped'); // the closing copy stays where it ended up
        setTimeout(onDismiss, ms - 20);
      } else {
        set(0, `translate 0.45s ${SPRING}`);
      }
    };

    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchmove', onMove, { passive: false });
    root.addEventListener('touchend', onEnd);
    root.addEventListener('touchcancel', onEnd);
    return () => {
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onEnd);
    };
  }, [rootRef, onDismiss, enabled]);
}
