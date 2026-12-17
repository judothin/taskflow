// ============================================================
// Dragging, for everything in the app you can pick up and move.
//
// pointerDrag() is the one way things are dragged: it follows the mouse
// itself rather than the browser's drag and drop, which only counts a drop
// once it has sent a "drag over", so a quick flick used to slide back, and
// a link or picture inside could start a drag of its own. Here a press that
// moves 4px picks the thing up, a copy of it floats under the pointer, the
// page or list scrolls when you near an edge, Esc puts it back, and letting
// go lands it wherever the pointer is, however fast that was. The click
// that ends a drag is swallowed, so dropping a link doesn't open it.
// (Dropping files from your computer still uses the browser's drag: only
// it can carry them.)
//
// useSortable() builds drag-to-reorder on it, the way it feels in Asana:
// as you drag, the other items slide aside to open a grey slot where yours
// will land, and on drop it settles into that slot.
//
//   const sort = useSortable({ ids, axis: 'x', onMove: (fromId, toId, after) => … });
//   <li {...sort.item(id)} className={`row ${sort.ghost(id)}`}>
//     <span {...sort.handle(id)}>⠿</span> …
//
// item(id) goes on each item (the thing that moves and becomes the slot);
// handle(id) on what you grab, often the item itself. An item with no
// handle (a spacer) still makes room but can't be picked up.
//
// Items keep their DOM order while you drag: the movement is all CSS
// transforms, so nothing re-renders mid-drag and nothing flickers. The new
// order is handed to onMove on drop, and the offsets are cleared as the
// list re-renders in that order.
// ============================================================
import { useLayoutEffect, useRef, useState } from 'react';

let groups = 0;

const KEEP = [
  'display', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'align-items', 'align-self',
  'justify-content', 'gap', 'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row', 'place-items',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
  'white-space', 'text-overflow', 'overflow', 'color', 'opacity', 'visibility', 'background-color', 'background-image',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
  'border-top', 'border-right', 'border-bottom', 'border-left', 'min-width', 'max-width', 'min-height', 'max-height',
  'object-fit', 'aspect-ratio', 'mask-image', '-webkit-mask-image', 'mask-size', '-webkit-mask-size', 'fill', 'stroke',
];
const zoomOf = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

/**
 * The floating copy: a copy of el under the pointer (picked up at x0, y0).
 * move(x, y) as the pointer moves; done() when it's let go, and the copy
 * glides into wherever el (or resolve()) has ended up, then goes away.
 */
function float(el, x0, y0, resolve) {
  const z = zoomOf();
  const r = el.getBoundingClientRect();
  const copy = el.cloneNode(true);
  [copy, ...copy.querySelectorAll('[data-sort-group],[data-drag-scope],[id]')].forEach(n => {
    n.removeAttribute('data-sort-group'); n.removeAttribute('data-sort-id'); n.removeAttribute('id');
    n.removeAttribute('data-drag-scope'); n.removeAttribute('data-drag-key');
  });
  // The copy lives at the end of the page, away from the styles its spot
  // gave it (sidebar, board…): carry the look over so nothing shifts.
  const a = [el, ...el.querySelectorAll('*')];
  const b = [copy, ...copy.querySelectorAll('*')];
  a.forEach((src, i) => {
    const dst = b[i];
    if (!dst || !dst.style) return;
    const cs = getComputedStyle(src);
    KEEP.forEach(k => { dst.style.setProperty(k, cs.getPropertyValue(k)); });
    if (i && (src.tagName === 'IMG' || src.tagName === 'svg' || src.tagName === 'CANVAS')) {
      dst.style.width = cs.width; dst.style.height = cs.height;
    }
  });
  copy.removeAttribute('draggable');
  copy.classList.add('tf-lift');
  copy.setAttribute('aria-hidden', 'true');
  // Scaled about where it was grabbed, so the spot under the pointer stays put.
  const ox = (x0 - r.left) / z, oy = (y0 - r.top) / z;
  Object.assign(copy.style, {
    position: 'fixed', left: `${r.left / z}px`, top: `${r.top / z}px`,
    width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`,
    margin: '0', transform: 'none', translate: '0px 0px', scale: '1', rotate: '0deg',
    transformOrigin: `${ox}px ${oy}px`, transition: 'none', animation: 'none',
    pointerEvents: 'none', // so what's under the pointer is what's under the copy
  });
  document.body.appendChild(copy);
  // Position follows the pointer exactly (translate, never eased); the lift
  // (scale) and the lean into the movement (rotate) ease on their own.
  const LIFT = 'scale 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), rotate 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
  const tall = el.offsetHeight > 120; // big cards lean less
  let dx = 0, dy = 0, lean = 0, lastX = x0, lastT = performance.now();
  requestAnimationFrame(() => { copy.style.transition = LIFT; copy.style.scale = '1.03'; });
  const move = (x, y) => {
    dx = (x - x0) / z; dy = (y - y0) / z;
    copy.style.translate = `${dx}px ${dy}px`;
    // Lean toward the way it's moving, a little, settling back as it slows.
    const now = performance.now();
    const v = (x - lastX) / Math.max(8, now - lastT); // px per ms
    lastX = x; lastT = now;
    lean = lean * 0.6 + Math.max(-1, Math.min(1, v)) * 0.4;
    copy.style.rotate = `${(lean * (tall ? 2 : 3)).toFixed(2)}deg`;
  };
  const done = () => {
    // Wait for the list to show its new order, then glide there. (A timer,
    // not frames: frames stop in a hidden tab and the copy would linger.)
    setTimeout(() => {
      const home = el.isConnected && !el.hasAttribute('data-drag-hidden') ? el : resolve?.();
      const to = home?.isConnected ? home.getBoundingClientRect() : null;
      if (!to) { copy.remove(); return; }
      dx = (to.left - r.left) / z; dy = (to.top - r.top) / z;
      copy.classList.add('is-settling');
      copy.style.transition = 'translate 0.24s cubic-bezier(0.22, 1, 0.36, 1), scale 0.24s cubic-bezier(0.22, 1, 0.36, 1), rotate 0.24s ease-out, box-shadow 0.24s, opacity 0.24s';
      copy.style.translate = `${dx}px ${dy}px`;
      copy.style.scale = '1';
      copy.style.rotate = '0deg';
      home.style.visibility = 'hidden';
      setTimeout(() => { home.style.visibility = ''; copy.remove(); }, 250);
    }, 34);
  };
  return { move, done };
}

// How far a press moves before it becomes a drag.
const SLOP = 4;
// Near an edge (px), the page or list under you scrolls, up to SPEED px a frame.
const EDGE = 56;
const SPEED = 18;

// The boxes that could scroll under the pointer: el's scrolling ancestors
// (nearest first), then the page.
function scrollers(el) {
  const out = [];
  for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    const y = /(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight;
    const x = /(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth;
    if (x || y) out.push(p);
  }
  out.push(document.scrollingElement || document.documentElement);
  return out;
}

// Scroll whatever's under the pointer when it's near that box's edge.
function autoScroll(boxes, x, y) {
  const ramp = (d) => (d < EDGE ? Math.ceil(SPEED * (1 - Math.max(0, d) / EDGE)) : 0);
  for (const box of boxes) {
    const page = box === document.scrollingElement || box === document.documentElement;
    const r = page ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } : box.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const dy = ramp(r.bottom - y) - ramp(y - r.top);
    const dx = ramp(r.right - x) - ramp(x - r.left);
    const sy = box.scrollTop, sx = box.scrollLeft;
    if (dy) box.scrollTop += dy;
    if (dx) box.scrollLeft += dx;
    if (box.scrollTop !== sy || box.scrollLeft !== sx) return true;
  }
  return false;
}

/**
 * Start following a press (call from onPointerDown). Nothing happens until
 * it moves SLOP px; then el is picked up:
 *   onStart()            it's been picked up
 *   onMove(x, y)         the pointer moved (or the page scrolled under it)
 *   onEnd(x, y, cancel)  let go (cancel: Esc, or the browser took over)
 * resolve() finds el again if the drop re-rendered it somewhere else.
 * Touch is left alone, so it still scrolls. Returns false if it didn't take
 * the press (another drag inside already did, or it's in a text field).
 */
export function pointerDrag(e, { el, resolve, onStart, onMove, onEnd }) {
  if (e.button !== 0 || e.pointerType === 'touch') return false;
  const native = e.nativeEvent || e;
  // Nested draggables: the innermost one takes the press.
  if (native.tfDragTaken) return false;
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return false;
  native.tfDragTaken = true;
  const x0 = e.clientX, y0 = e.clientY;
  let last = { x: x0, y: y0 };
  let f = null;
  let boxes = null;
  let raf = 0;

  // While near an edge: keep scrolling, and keep the drop spot up to date.
  const tick = () => {
    raf = 0;
    if (!f) return;
    if (autoScroll(boxes, last.x, last.y)) {
      onMove?.(last.x, last.y);
      raf = requestAnimationFrame(tick);
    }
  };
  const move = (ev) => {
    last = { x: ev.clientX, y: ev.clientY };
    if (!f) {
      if (Math.hypot(last.x - x0, last.y - y0) < SLOP) return;
      window.getSelection?.()?.removeAllRanges();
      f = float(el, x0, y0, resolve);
      boxes = scrollers(el);
      document.documentElement.classList.add('tf-sorting');
      onStart?.();
    }
    ev.preventDefault();
    f.move(last.x, last.y);
    onMove?.(last.x, last.y);
    if (!raf) raf = requestAnimationFrame(tick);
  };
  const stop = (cancel) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', abort, true);
    window.removeEventListener('keydown', esc, true);
    window.removeEventListener('blur', abort);
    if (!f) return;
    cancelAnimationFrame(raf);
    document.documentElement.classList.remove('tf-sorting');
    onEnd?.(last.x, last.y, cancel);
    f.done();
    // The press ends in a click on whatever was grabbed: not after a drag.
    const eat = (c) => { c.preventDefault(); c.stopPropagation(); };
    window.addEventListener('click', eat, true);
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
  };
  const up = (ev) => { last = { x: ev.clientX, y: ev.clientY }; stop(false); };
  const abort = () => stop(true);
  const esc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(true); } };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', abort, true);
  window.addEventListener('keydown', esc, true);
  window.addEventListener('blur', abort);
  return true;
}

/** Keeps links and pictures inside a draggable from starting the browser's own drag. */
export const noNativeDrag = (e) => {
  if (e.dataTransfer?.types?.includes?.('Files')) return;
  e.preventDefault();
};

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const MOVE = `transform 0.22s ${EASE}`;

// How far the page and its scrolling boxes have scrolled, along one axis.
function scrolled(el, axis) {
  let n = axis === 'x' ? window.scrollX : window.scrollY;
  for (let p = el.parentElement; p; p = p.parentElement) n += axis === 'x' ? p.scrollLeft : p.scrollTop;
  return n;
}

export function useSortable({ ids, axis = 'y', onMove }) {
  const group = useRef(null);
  if (group.current == null) group.current = `sort${++groups}`;
  const [dragging, setDragging] = useState(null);
  const st = useRef(null);       // the drag in progress
  const settle = useRef(false);  // dropped: clear offsets once the new order renders
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const els = () => [...document.querySelectorAll(`[data-sort-group="${group.current}"]`)];

  const clear = (animate) => {
    els().forEach(el => {
      el.style.transition = animate ? MOVE : 'none';
      el.style.transform = '';
    });
    if (!animate) requestAnimationFrame(() => els().forEach(el => { el.style.transition = ''; }));
  };

  // The list has re-rendered in its new order: drop the offsets before it paints.
  const clearRef = useRef(clear);
  clearRef.current = clear;
  const key = ids.join('|');
  useLayoutEffect(() => {
    if (!settle.current) return;
    settle.current = false;
    clearRef.current(false);
  }, [key]);

  // Measure the list and return the drag: place(pos) moves the others
  // aside for a pointer at pos; finish() drops where it is now.
  const begin = (own, id) => {
    const list = els();
    const from = list.indexOf(own);
    const X = axis === 'x';
    const items = list.map(el => {
      const r = el.getBoundingClientRect();
      return { el, id: el.getAttribute('data-sort-id'), start: X ? r.left : r.top, end: X ? r.right : r.bottom, off: X ? el.offsetLeft : el.offsetTop, size: X ? el.offsetWidth : el.offsetHeight };
    });
    // The space each item takes, gap included (layout pixels, for transforms).
    items.forEach((it, i) => {
      const next = items[i + 1], prev = items[i - 1];
      const gap = next ? next.off - (it.off + it.size) : prev ? it.off - (prev.off + prev.size) : 0;
      it.step = it.size + Math.max(0, gap);
    });
    const s = { items, from, axis, scroll0: scrolled(own, axis), own, target: null, frame: 0, done: false };

    s.place = (pos) => {
      const shift = scrolled(own, axis) - s.scroll0;
      const fwd = [], back = [];
      items.forEach((it, i) => {
        if (i === from) return;
        const mid = (it.start + it.end) / 2 - shift;
        if (i > from && pos > mid) fwd.push(i);
        else if (i < from && pos < mid) back.push(i);
      });
      const mine = items[from].step;
      let self = 0;
      items.forEach((it, i) => {
        if (i === from) return;
        const d = fwd.includes(i) ? -mine : back.includes(i) ? mine : 0;
        if (d > 0) self -= it.step;
        if (d < 0) self += it.step;
        it.el.style.transform = d ? (X ? `translate3d(${d}px,0,0)` : `translate3d(0,${d}px,0)`) : '';
      });
      items[from].el.style.transform = self ? (X ? `translate3d(${self}px,0,0)` : `translate3d(0,${self}px,0)`) : '';
      s.target = fwd.length ? { id: items[Math.max(...fwd)].id, after: true }
        : back.length ? { id: items[Math.min(...back)].id, after: false } : null;
    };
    s.finish = () => {
      s.done = true;
      if (s.target) {
        settle.current = true;
        // If the order doesn't change (a no-op drop), still let go of the offsets.
        setTimeout(() => { if (settle.current) { settle.current = false; clear(false); } }, 400);
        onMoveRef.current?.(id, s.target.id, s.target.after);
      } else clear(true);
    };
    return s;
  };

  const press = (e, id, imageFrom) => {
    if (st.current) return;
    const own = e.currentTarget.closest(`[data-sort-group="${group.current}"]`);
    if (!own) return;
    const X = axis === 'x';
    let s = null;
    pointerDrag(e, {
      el: (imageFrom && (own.closest(imageFrom) || own.querySelector(imageFrom))) || own,
      onStart: () => {
        s = begin(own, id);
        st.current = s;
        // An entrance animation would hold its own transform over ours.
        s.items.forEach(it => { it.el.style.animation = 'none'; it.el.style.transition = MOVE; });
        setDragging(id);
      },
      onMove: (x, y) => {
        if (s.frame) return;
        s.frame = requestAnimationFrame(() => { s.frame = 0; s.place(X ? x : y); });
      },
      onEnd: (x, y, cancel) => {
        if (s.frame) { cancelAnimationFrame(s.frame); s.frame = 0; }
        if (cancel) clear(true);
        else { s.place(X ? x : y); s.finish(); }
        st.current = null;
        setDragging(null);
      },
    });
  };

  return {
    dragging,
    item: (id) => ({ 'data-sort-group': group.current, 'data-sort-id': String(id) }),
    /** 'is-sort-ghost' on the item being moved (it shows as the grey slot). */
    ghost: (id) => (dragging != null && String(dragging) === String(id) ? 'is-sort-ghost' : ''),
    handle: (id, imageFrom) => ({
      'data-drag-handle': '',
      onPointerDown: (e) => press(e, id, imageFrom),
      onDragStart: noNativeDrag,
    }),
  };
}
