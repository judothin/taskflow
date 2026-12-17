// ============================================================
// Drag a task anywhere tasks are listed (list rows, cards, board columns):
// as you drag, a grey slot opens where it will land and the tasks around it
// glide aside, within its group or into another (a different section or
// priority) when that group takes it. On drop it settles into the slot.
//
//   const drag = useTaskDrag({ groups, canMove, onDrop });
//   groups: [{ key, ids }] in the order shown
//   canMove(fromKey, toKey) → may a task go from one group to the other
//   onDrop({ id, from, to, order }) → order: the target group's ids after
//
//   <section {...drag.zone(key)}>
//     {drag.layout(key, ids).map(x => x.slot
//        ? <div key="slot" {...drag.slot()} />
//        : <Row key={x.id} {...drag.item(x.id)} />)}
//
// Unlike lib/sortable's useSortable (one straight list, moved with
// transforms), the list really re-renders in the new order while you drag,
// so it works for grids and across groups. It follows the pointer itself
// (pointerDrag), so a quick flick still lands.
// ============================================================
import { useLayoutEffect, useRef, useState } from 'react';
import { pointerDrag, noNativeDrag } from './sortable';

let scopes = 0;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const zoomOf = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

// Where an element sits in the layout, without any glide in progress.
function layoutRect(el) {
  const r = el.getBoundingClientRect();
  const t = getComputedStyle(el).translate;
  if (!t || t === 'none') return r;
  const [x = 0, y = 0] = t.split(' ').map(v => parseFloat(v) || 0);
  const z = zoomOf();
  return { left: r.left - x * z, right: r.right - x * z, top: r.top - y * z, bottom: r.bottom - y * z, width: r.width, height: r.height };
}

export default function useTaskDrag({ groups, canMove = (a, b) => a === b, onDrop }) {
  const scope = useRef(null);
  if (scope.current == null) scope.current = `td${++scopes}`;
  const [drag, setDrag] = useState(null);      // { id, from, h }
  const [spot, setSpot] = useState(null);      // { group, index } among the others in that group
  const before = useRef(null);                 // rects before a reorder, for the glide
  const moved = useRef(new Set());             // ids dragged here: they don't replay their entrance
  const live = useRef({});
  live.current = { drag, spot, groups, canMove, onDrop };

  const nodes = () => [...document.querySelectorAll(`[data-drag-scope="${scope.current}"]`)];
  const capture = () => {
    if (reduced()) return;
    const m = new Map();
    nodes().forEach(el => m.set(el.getAttribute('data-drag-key'), el.getBoundingClientRect()));
    before.current = m;
  };

  // After each reorder: everything that moved glides from where it was.
  useLayoutEffect(() => {
    const was = before.current;
    if (!was) return;
    before.current = null;
    const z = zoomOf();
    nodes().forEach(el => {
      const a = was.get(el.getAttribute('data-drag-key'));
      if (!a || el.hasAttribute('data-drag-hidden')) return;
      const b = el.getBoundingClientRect();
      const dx = (a.left - b.left) / z, dy = (a.top - b.top) / z;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      el.getAnimations().forEach(x => { if (x.id === 'td-glide') x.cancel(); });
      const anim = el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: 220, easing: EASE });
      anim.id = 'td-glide';
    });
  });

  const move = (next) => {
    const cur = live.current.spot;
    if (cur && next && cur.group === next.group && cur.index === next.index) return;
    capture();
    live.current.spot = next; // read straight away by a drop
    setSpot(next);
  };

  const end = () => {
    if (!live.current.drag) return;
    capture();
    setDrag(null);
    setSpot(null);
  };

  // The pointer is over a group: where among its tasks would this one go?
  // Counts the tasks that come before the pointer, in reading order: rows
  // above it, or to its left on its own row.
  const zones = useRef(new Map()); // zone element id → group key
  const over = (x, y) => {
    const { drag: d, canMove: ok } = live.current;
    if (!d) return;
    const prefix = `${scope.current}:`;
    const zoneEl = document.elementsFromPoint(x, y)
      .map(n => n.closest?.('[data-drag-zone]'))
      .find(z => z && z.getAttribute('data-drag-zone').startsWith(prefix));
    if (!zoneEl) return;
    const key = zones.current.get(zoneEl.getAttribute('data-drag-zone'));
    if (key === undefined || !ok(d.from, key)) return;
    const zr = zoneEl.getBoundingClientRect();
    const els = [...zoneEl.querySelectorAll(`[data-drag-scope="${scope.current}"]`)]
      .filter(el => el.getAttribute('data-drag-key') !== String(d.id) && el.getAttribute('data-drag-key') !== 'slot' && el.closest('[data-drag-zone]') === zoneEl);
    let index = 0;
    els.forEach(el => {
      const r = layoutRect(el);
      const list = r.width > zr.width * 0.6;
      const beforePointer = y > r.bottom || (y >= r.top && (list ? y > r.top + r.height / 2 : x > r.left + r.width / 2));
      if (beforePointer) index += 1;
    });
    move({ group: key, index });
  };

  const drop = () => {
    const { drag: d, spot: s, groups: gs, onDrop: done } = live.current;
    if (!d || !s) { end(); return; }
    const others = (gs.find(g => g.key === s.group)?.ids || []).filter(x => x !== d.id);
    const order = [...others.slice(0, s.index), d.id, ...others.slice(s.index)];
    capture();
    done?.({ id: d.id, from: d.from, to: s.group, order });
    setDrag(null);
    setSpot(null);
  };

  // Attributes, not a style: the row's own style prop would replace it.
  // Hidden: the one being dragged (the slot stands in for it). Moved: once
  // dropped it just appears under the settling copy, no fade-in again.
  const item = (id, group) => ({
    'data-drag-scope': scope.current,
    'data-drag-key': String(id),
    'data-drag-handle': '',
    ...(drag?.id === id ? { 'data-drag-hidden': '' } : {}),
    ...(moved.current.has(id) ? { 'data-drag-moved': '' } : {}),
    onDragStart: noNativeDrag,
    onPointerDown: (e) => {
      const el = e.currentTarget;
      let frame = 0;
      pointerDrag(e, {
        el,
        resolve: () => document.querySelector(`[data-drag-scope="${scope.current}"][data-drag-key="${CSS.escape(String(id))}"]`),
        onStart: () => {
          const r = el.getBoundingClientRect();
          const ids = live.current.groups.find(g => g.key === group)?.ids || [];
          const index = ids.filter(x => x !== id).length ? ids.indexOf(id) : 0;
          const d = { id, from: group, h: r.height / zoomOf(), w: r.width / zoomOf() };
          moved.current.add(id);
          capture();
          live.current.drag = d; live.current.spot = { group, index };
          setDrag(d);
          setSpot({ group, index });
        },
        onMove: (x, y) => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => over(x, y));
        },
        onEnd: (x, y, cancel) => {
          cancelAnimationFrame(frame);
          if (cancel) { end(); return; }
          over(x, y);
          drop();
        },
      });
    },
  });

  const zone = (key) => {
    const id = `${scope.current}:${key}`;
    zones.current.set(id, key);
    return { 'data-drag-zone': id };
  };

  /**
   * What a group shows: its tasks, the one being dragged hidden in place,
   * and the slot where it would land.
   *   → [{ id } | { slot: true }]
   */
  const layout = (key, ids) => {
    if (!drag || !spot) return ids.map(id => ({ id }));
    const out = [];
    let n = 0;
    ids.forEach(id => {
      if (id === drag.id) { out.push({ id }); return; }
      if (spot.group === key && n === spot.index) out.push({ slot: true });
      out.push({ id });
      n += 1;
    });
    if (spot.group === key && n <= spot.index) out.push({ slot: true });
    return out;
  };

  const slot = () => ({
    'data-drag-scope': scope.current,
    'data-drag-key': 'slot',
    className: 'tf-drop-slot',
    style: { height: drag ? `${drag.h}px` : undefined },
    'aria-hidden': true,
  });

  return { item, zone, layout, slot, dragging: drag?.id ?? null, dragFrom: drag?.from ?? null, over: drag ? spot?.group ?? null : null };
}
