import { useCallback, useEffect, useState } from 'react';

/**
 * Keeps a saved order of ids in step with the ids that exist now: unknown
 * ones are dropped, new ones slot in after whatever precedes them by default.
 */
export function mergeOrder(saved, defaults) {
  if (!Array.isArray(saved)) return defaults;
  const out = saved.filter(id => defaults.includes(id));
  defaults.forEach((id, i) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(defaults[j]);
      if (k !== -1) { at = k + 1; break; }
    }
    out.splice(at, 0, id);
  });
  return out;
}

export function moveId(list, fromId, toId, after) {
  if (fromId === toId) return list;
  const out = list.filter(id => id !== fromId);
  let at = out.indexOf(toId);
  if (at === -1) return list;
  if (after) at += 1;
  out.splice(at, 0, fromId);
  return out;
}

/** An order of ids saved in this browser under `key`. */
export function useSavedOrder(key, defaults) {
  const read = useCallback(() => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }, [key]);
  const [saved, setSaved] = useState(read);
  useEffect(() => { setSaved(read()); }, [read]);
  const order = mergeOrder(saved, defaults);
  const save = (next) => {
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage blocked */ }
  };
  const reset = () => {
    setSaved(null);
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
  };
  return [order, save, reset, Array.isArray(saved)];
}

/**
 * Drag-to-reorder for a vertical list. target(id) goes on each drop zone
 * (and adds drop-before / drop-after / is-dragging classes), handle(id) on
 * whatever you grab, often the same element. `fixed` ids are drop targets
 * that can't themselves be dragged.
 */
export default function useReorder(order, onChange) {
  const [dragId, setDragId] = useState(null);
  const [drop, setDrop] = useState(null);
  const finish = () => { setDragId(null); setDrop(null); };

  const target = (id) => ({
    className: [
      dragId === id ? 'is-dragging' : '',
      drop?.id === id ? (drop.after ? 'drop-after' : 'drop-before') : '',
    ].filter(Boolean).join(' '),
    onDragOver: (e) => {
      if (!dragId) return;           // a drag from some other list
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dragId === id) { if (drop) setDrop(null); return; }
      const r = e.currentTarget.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      if (drop?.id !== id || drop.after !== after) setDrop({ id, after });
    },
    onDrop: (e) => {
      if (!dragId) return;
      e.preventDefault();
      e.stopPropagation();
      if (drop) onChange(moveId(order, dragId, drop.id, drop.after));
      finish();
    },
  });

  const handle = (id, dragImageFrom) => ({
    draggable: true,
    onDragStart: (e) => {
      e.stopPropagation();           // nested lists: only the innermost drags
      setDragId(id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
      const el = dragImageFrom ? e.currentTarget.closest(dragImageFrom) : null;
      if (el) e.dataTransfer.setDragImage(el, 20, 16);
    },
    onDragEnd: finish,
  });

  return { target, handle, dragging: !!dragId };
}
