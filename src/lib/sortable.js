// ============================================================
// Drag to reorder, the way it feels in Asana: as you drag, the other items
// slide aside to open a grey slot where yours will land, and on drop it
// settles into that slot. Shared by every reorderable list in the app.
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

// A see-through 1px picture, so the browser draws nothing of its own.
const BLANK = typeof Image !== 'undefined' ? new Image() : null;
if (BLANK) BLANK.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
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
 * Pick el up: hide the browser's own drag picture (it comes apart on a
 * zoomed page) and float a copy of el under the pointer instead. On drop
 * the copy glides into wherever el has ended up, then goes away.
 * Call it from a dragstart handler. `resolve` finds el again if the drop
 * re-rendered it somewhere else (a task dropped into another group).
 */
export function lift(e, el, resolve) {
  if (!el || !e.dataTransfer) return;
  if (BLANK) e.dataTransfer.setDragImage(BLANK, 0, 0);
  const z = zoomOf();
  const r = el.getBoundingClientRect();
  const copy = el.cloneNode(true);
  [copy, ...copy.querySelectorAll('[data-sort-group],[id]')].forEach(n => {
    n.removeAttribute('data-sort-group'); n.removeAttribute('data-sort-id'); n.removeAttribute('id');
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
  Object.assign(copy.style, {
    position: 'fixed', left: `${r.left / z}px`, top: `${r.top / z}px`,
    width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`,
    margin: '0', transform: 'none', transition: 'none', animation: 'none',
  });
  document.body.appendChild(copy);
  const x0 = e.clientX, y0 = e.clientY;
  let dx = 0, dy = 0;
  const at = (scale) => `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
  requestAnimationFrame(() => { copy.style.transition = 'transform 0.16s cubic-bezier(0.22, 1, 0.36, 1)'; copy.style.transform = at(1.03); });
  const move = (ev) => {
    if (!ev.clientX && !ev.clientY) return;
    dx = (ev.clientX - x0) / z; dy = (ev.clientY - y0) / z;
    copy.style.transition = 'none';
    copy.style.transform = at(1.03);
  };
  const done = () => {
    document.removeEventListener('dragover', move, true);
    document.removeEventListener('dragend', done, true);
    // Wait for the list to show its new order, then glide there. (A timer,
    // not frames: frames stop in a hidden tab and the copy would linger.)
    setTimeout(() => {
      const home = el.isConnected && el.style.display !== 'none' ? el : resolve?.();
      const to = home?.isConnected ? home.getBoundingClientRect() : null;
      if (!to) { copy.remove(); return; }
      dx = (to.left - r.left) / z; dy = (to.top - r.top) / z;
      copy.classList.add('is-settling');
      copy.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.2s, opacity 0.2s';
      copy.style.transform = at(1);
      home.style.visibility = 'hidden';
      setTimeout(() => { home.style.visibility = ''; copy.remove(); }, 210);
    }, 34);
  };
  document.addEventListener('dragover', move, true);
  document.addEventListener('dragend', done, true);
}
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

  const start = (e, id, imageFrom) => {
    e.stopPropagation();           // nested lists: only the innermost drags
    const g = group.current;
    const own = e.currentTarget.closest(`[data-sort-group="${g}"]`);
    if (!own) return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(id));
    lift(e, (imageFrom && e.currentTarget.closest(imageFrom)) || own);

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
    st.current = s;

    const place = (pos) => {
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

    const over = (ev) => {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      const pos = X ? ev.clientX : ev.clientY;
      if (s.frame) return;
      s.frame = requestAnimationFrame(() => { s.frame = 0; place(pos); });
    };
    const drop = (ev) => {
      ev.preventDefault();
      if (s.frame) { cancelAnimationFrame(s.frame); s.frame = 0; place(X ? ev.clientX : ev.clientY); }
      s.done = true;
      if (s.target) {
        settle.current = true;
        // If the order doesn't change (a no-op drop), still let go of the offsets.
        setTimeout(() => { if (settle.current) { settle.current = false; clear(false); } }, 400);
        onMoveRef.current?.(id, s.target.id, s.target.after);
      } else clear(true);
    };
    s.cleanup = () => {
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop);
      if (s.frame) cancelAnimationFrame(s.frame);
    };
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop);

    // After the browser has taken its picture of what you're dragging.
    requestAnimationFrame(() => {
      if (st.current !== s) return;
      // An entrance animation would hold its own transform over ours.
      items.forEach(it => { it.el.style.animation = 'none'; it.el.style.transition = MOVE; });
      setDragging(id);
    });
  };

  const end = () => {
    const s = st.current;
    st.current = null;
    setDragging(null);
    if (!s) return;
    s.cleanup();
    if (!s.done) clear(true); // let go outside: slide back
  };

  return {
    dragging,
    item: (id) => ({ 'data-sort-group': group.current, 'data-sort-id': String(id) }),
    /** 'is-sort-ghost' on the item being moved (it shows as the grey slot). */
    ghost: (id) => (dragging != null && String(dragging) === String(id) ? 'is-sort-ghost' : ''),
    handle: (id, imageFrom) => ({
      draggable: true,
      onDragStart: (e) => start(e, id, imageFrom),
      onDragEnd: end,
    }),
  };
}
