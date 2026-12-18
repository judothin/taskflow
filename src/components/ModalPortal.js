import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import useSheetGestures from './SheetGestures';
import useIsPhone from '../lib/useIsPhone';

// ── Page scroll lock ──────────────────────────────────────────
// While something takes over the page (a dialog, a sheet, search), the page
// behind it mustn't scroll, but its scrollbar stays put: hiding it made the
// page jump and looked like the page had changed. So on desktop nothing is
// hidden. Instead, scrolling the page is refused, by wheel, keys or dragging
// the scrollbar, while anything scrollable inside the open thing still
// scrolls as normal.
//
// Phones (touch, overlay scrollbars that only show while scrolling) keep the
// simpler overflow lock, which is the only thing iOS reliably respects.
// <html> is the real scroller (index.css sets `html { overflow-x: clip }`).
//
// Ref-counted: modals nest (an image zoom over a task form, a confirm over a
// sheet), and whichever one closes first mustn't unlock the page early.
let lockCount = 0;
let saved = null;

const touchOnly = () => typeof window !== 'undefined' && window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;

// Can `el`, or something between it and the page, scroll this way?
function canScroll(target, dx, dy) {
  for (let el = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (!(el instanceof Element)) continue;
    const cs = getComputedStyle(el);
    if (dy && /(auto|scroll|overlay)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
    }
    if (dx && /(auto|scroll|overlay)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
    }
  }
  return false;
}

const SCROLL_KEYS = { ' ': 1, PageUp: -1, PageDown: 1, ArrowUp: -1, ArrowDown: 1, Home: -1, End: 1 };
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

const onWheel = (e) => {
  if (e.ctrlKey) return; // pinch-zoom
  if (!canScroll(e.target, e.deltaX, e.deltaY)) e.preventDefault();
};
const onKey = (e) => {
  const dir = SCROLL_KEYS[e.key];
  if (!dir || typing(e.target)) return;
  const d = e.key === ' ' && e.shiftKey ? -1 : dir;
  if (!canScroll(e.target, 0, d)) e.preventDefault();
};
// Dragging the scrollbar can't be refused up front, so the page is put back.
const onScroll = () => {
  if (saved && (window.scrollY !== saved.y || window.scrollX !== saved.x)) window.scrollTo(saved.x, saved.y);
};

function lockScroll() {
  if (lockCount++ > 0) return;
  saved = { x: window.scrollX, y: window.scrollY, touch: touchOnly() };
  if (saved.touch) {
    const doc = document.documentElement;
    saved.htmlOverflow = doc.style.overflow;
    saved.bodyOverflow = document.body.style.overflow;
    doc.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return;
  }
  window.addEventListener('wheel', onWheel, { passive: false, capture: true });
  window.addEventListener('keydown', onKey, { capture: true });
  window.addEventListener('scroll', onScroll, { passive: true });
}

function unlockScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount > 0 || !saved) return;
  if (saved.touch) {
    document.documentElement.style.overflow = saved.htmlOverflow;
    document.body.style.overflow = saved.bodyOverflow;
  } else {
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('keydown', onKey, { capture: true });
    window.removeEventListener('scroll', onScroll);
  }
  saved = null;
}

/**
 * Renders its children into a dedicated node appended to <body>, escaping any
 * ancestor stacking context or CSS transform/filter that would otherwise
 * re-anchor a `position: fixed` overlay to the card it lives in (which breaks
 * both centering and z-index layering). Every modal in the app should render
 * through this so `.modal-overlay` is always positioned against the viewport.
 *
 * Also freezes the page behind it — see the scroll lock above.
 */
// ── Exit animation ────────────────────────────────────────────
// Modals are mounted with `{open && <ModalPortal>…}`, so on close React
// removes them in one go and there's nothing left to animate — they just
// vanished. Rather than giving every modal in the app its own closing state,
// the portal leaves a frozen copy of itself behind: an inert clone of the DOM
// it was showing, which plays the exit (index.css, .modal-portal-exit) and
// then removes itself. The clone can't be clicked and isn't read out.
//
// Two timing details make or break this:
//   - The copy is taken in a LAYOUT effect's cleanup. React empties the
//     portal before plain effect cleanups run, so copying there found nothing
//     and the exit silently never played.
//   - It's only shown once the portal is really gone. In development React
//     mounts everything twice (StrictMode), and the throwaway first unmount
//     used to play a close animation over the modal as it opened — the
//     stutter on open. If the portal is back by the time the copy would
//     show, it was one of those, and the copy is dropped.
const EXIT_MS = 380; // the longest close (Phone.css, ps-down)
const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// What a DOM copy doesn't carry over: what's typed in fields (a property,
// not an attribute), ticks, picked options and anything drawn on a canvas.
function copyLiveState(from, to) {
  const a = from.querySelectorAll('input, textarea, select, canvas');
  const b = to.querySelectorAll('input, textarea, select, canvas');
  a.forEach((src, i) => {
    const dst = b[i];
    if (!dst || dst.tagName !== src.tagName) return;
    if (src.tagName === 'CANVAS') {
      try { dst.getContext('2d')?.drawImage(src, 0, 0); } catch { /* tainted or empty */ }
    } else if (src.type === 'checkbox' || src.type === 'radio') {
      dst.checked = src.checked;
    } else if (src.type !== 'file') {
      dst.value = src.value;
    }
  });
}

function snapshot(el) {
  if (!el.firstChild || reducedMotion()) return null;
  const clone = el.cloneNode(true);
  copyLiveState(el, clone);
  // A clone starts scrolled to the top. Note where long modals were, to put
  // them back once the clone is on the page (a detached node can't scroll).
  const scrolls = [];
  el.querySelectorAll('*').forEach((node, i) => { if (node.scrollTop) scrolls.push([i, node.scrollTop]); });
  return { clone, scrolls };
}

// The closing animations (tf-fade-out, tf-sheet-out, tf-sheet-down, …).
const EXIT_NAME = /(out|down)$/i;

function playExit(snap) {
  const { clone, scrolls } = snap;
  clone.classList.add('modal-portal-exit');
  clone.setAttribute('aria-hidden', 'true');
  clone.setAttribute('inert', '');
  document.body.appendChild(clone);
  if (scrolls.length) {
    const nodes = clone.querySelectorAll('*');
    scrolls.forEach(([i, top]) => { if (nodes[i]) nodes[i].scrollTop = top; });
  }
  // A fresh copy replays every opening animation inside it (rows rising,
  // ticks popping, the panel sliding in) over the closing one: jump those to
  // where they'd finished, so only the close moves.
  let closing = false;
  clone.getAnimations({ subtree: true }).forEach((anim) => {
    const name = anim.animationName || '';
    if (EXIT_NAME.test(name)) { closing = true; return; }
    try { anim.finish(); } catch { anim.cancel(); } // an endless one can't finish
  });
  // Something with no close of its own (a lightbox, a picker) fades instead
  // of hanging there and then vanishing.
  if (!closing) {
    clone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out', fill: 'forwards' });
  }
  setTimeout(() => clone.remove(), EXIT_MS + 40);
}

// `animateExit={false}` for anything that animates its own close (search).
// `lockScroll={false}` keeps the page (and its scrollbar) as it is, for
// small boxes that float over the page rather than take it over.
export default function ModalPortal({ children, onDismiss, animateExit = true, lockScroll: lock = true }) {
  const elRef = useRef(null);
  const animateExitRef = useRef(animateExit);
  animateExitRef.current = animateExit;
  // Phones only: a sheet you can push back down. Opt-in per modal, because
  // only the caller knows how to close itself.
  useSheetGestures(elRef, onDismiss, useIsPhone());

  if (!elRef.current) {
    elRef.current = document.createElement('div');
    elRef.current.className = 'modal-portal';
  }

  // On the page before anything inside measures itself (a menu placing
  // itself against its button runs in a layout effect, before plain effects).
  useLayoutEffect(() => { document.body.appendChild(elRef.current); }, []);

  // Copy the modal while it's still there (see "Exit animation" above).
  const exitSnap = useRef(null);
  useLayoutEffect(() => {
    const el = elRef.current;
    return () => { exitSnap.current = animateExitRef.current ? snapshot(el) : null; };
  }, []);

  const lockRef = useRef(lock);
  useEffect(() => {
    const el = elRef.current;
    const locked = lockRef.current;
    document.body.appendChild(el);
    if (locked) lockScroll();
    return () => {
      if (locked) unlockScroll();
      if (el.parentNode) el.parentNode.removeChild(el);
      const snap = exitSnap.current;
      exitSnap.current = null;
      // After the current commit: a StrictMode re-mount will have put the
      // portal back by then, and there's nothing to animate.
      if (snap) queueMicrotask(() => { if (!el.isConnected) playExit(snap); });
    };
  }, []);

  return createPortal(children, elRef.current);
}
